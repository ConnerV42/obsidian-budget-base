import type { TFile } from 'obsidian';
import { BudgetData } from '../parser';
import { LatestWriteQueue, StateUpdate } from '../writeQueue';
import { BudgetUndoHistory, EMPTY_UNDO_STATE, UndoState, describeBudgetChange } from '../undo';

type BudgetDataUpdate = StateUpdate<BudgetData>;

export interface BudgetUpdateOptions {
  /** Set when a row was moved by hand: its new index. The move is saved, but it is not an undo step. */
  movedRowTo?: number;
}

export type ConflictResolutionStrategy = 'use-remote' | 'retry-local' | 'keep-paused';

export interface BudgetWriteConflict {
  reason: 'external-content-diverged';
  remoteContentParsable: boolean;
  localEditsPreserved: true;
  pendingLocalSerialized: string;
  remoteContentAtConflict: string;
  latestRemoteContent: string;
  baseContentAtConflict: string;
  detectedAt: number;
}

export interface BudgetConflictState extends BudgetWriteConflict {
  filePath: string;
}

export type PersistedBudgetConflictsByPath = Record<string, BudgetWriteConflict>;

interface FileSyncState {
  queue: LatestWriteQueue<BudgetData>;
  flushInProgress: boolean;
  /** Ends when the writes that run now are done. */
  flushDone: Promise<void>;
  baseContent: string;
  conflict: BudgetWriteConflict | null;
  history: BudgetUndoHistory;
  /** The note as it must be for the undo steps to apply. */
  historyContent: string | null;
}

interface BudgetPersistenceOptions {
  /** Must read the file itself, not a cached copy. */
  readFile: (file: TFile) => Promise<string>;
  /**
   * Reads the file, passes the text to `change`, and writes what it returns, with nothing in between.
   * When `change` throws, the file stays as it is.
   */
  changeFile: (file: TFile, change: (current: string) => string) => Promise<unknown>;
  getFileByPath: (filePath: string) => Promise<TFile | null> | TFile | null;
  parseBudget: (content: string) => BudgetData | null;
  serializeBudget: (data: BudgetData) => string;
  onSnapshotChange?: (filePath: string) => void;
  initialPersistedConflictsByPath?: PersistedBudgetConflictsByPath;
  onPersistedConflictsChange?: (conflictsByPath: PersistedBudgetConflictsByPath) => void;
  onConflict?: (file: TFile, conflict: BudgetWriteConflict) => void;
  onWriteError?: (file: TFile, error: unknown) => void;
}

/** Thrown inside `changeFile`, so a note that something else changed is not written. */
class ExternalChangeError extends Error {
  constructor(readonly content: string) {
    super('Budget write aborted due to external file change');
  }
}

export function shouldAbortWriteForExternalChange(
  baseContent: string,
  currentContent: string,
  nextSerialized: string
): boolean {
  return currentContent !== baseContent && currentContent !== nextSerialized;
}

export class BudgetPersistenceService {
  private fileSyncStates: Map<string, FileSyncState> = new Map();
  private persistedConflictsByPath: PersistedBudgetConflictsByPath;

  constructor(private options: BudgetPersistenceOptions) {
    this.persistedConflictsByPath = clonePersistedConflicts(
      options.initialPersistedConflictsByPath || {}
    );
  }

  getLatestData(filePath: string, sourceData: BudgetData, sourceContent: string): BudgetData {
    const state = this.getOrCreateFileState(filePath, sourceData, sourceContent);
    if (state.conflict) {
      this.syncConflictWithSource(filePath, state, sourceContent);
    }
    return state.queue.hasPendingWork || state.conflict
      ? state.queue.current
      : sourceData;
  }

  getLatestDataFromConflict(filePath: string, sourceContent: string): BudgetData | null {
    const state = this.getOrHydrateConflictState(filePath);
    if (!state || !state.conflict) {
      return null;
    }
    this.syncConflictWithSource(filePath, state, sourceContent);
    return state.queue.current;
  }

  getConflictState(filePath: string): BudgetConflictState | null {
    const state = this.fileSyncStates.get(filePath) ?? this.getOrHydrateConflictState(filePath);
    if (!state || !state.conflict) {
      return null;
    }
    return {
      filePath,
      ...cloneConflict(state.conflict)
    };
  }

  async updateBudgetFile(file: TFile, update: BudgetDataUpdate, { movedRowTo }: BudgetUpdateOptions = {}) {
    let state = this.fileSyncStates.get(file.path);
    if (!state) {
      const content = await this.options.readFile(file);
      const parsed = this.options.parseBudget(content);
      if (!parsed || parsed.type !== 'budget') {
        return;
      }
      state = this.getOrCreateFileState(file.path, parsed, content);
    }

    // Something else changed the note since the last step, so the older steps no longer fit.
    if (!this.isHistoryCurrent(state)) {
      state.history.clear();
    }

    const previousData = state.queue.current;
    const latestData = state.queue.apply(update);
    this.recordUndoStep(state, previousData, latestData, movedRowTo);

    if (state.conflict) {
      this.syncConflictPendingLocalSnapshot(file.path, state, latestData);
    }

    this.emitSnapshotChange(file.path);
    void this.flushBudgetFileWrites(file, state);
  }

  /** Waits for the writes that run now. False when the last change is not in the note. */
  async waitForSave(filePath: string): Promise<boolean> {
    const state = this.fileSyncStates.get(filePath);
    if (!state) return true;
    await state.flushDone;
    return !state.conflict && !state.queue.hasPendingWork;
  }

  /** A note keeps its undo steps and its open conflict when it, or a folder above it, gets a new name. */
  handleRename(oldPath: string, newPath: string) {
    const getMovedPath = (filePath: string): string | null => {
      if (filePath === oldPath) return newPath;
      return filePath.startsWith(`${oldPath}/`) ? newPath + filePath.slice(oldPath.length) : null;
    };

    for (const [filePath, state] of [...this.fileSyncStates]) {
      const movedPath = getMovedPath(filePath);
      if (movedPath === null) continue;
      this.fileSyncStates.delete(filePath);
      this.fileSyncStates.set(movedPath, state);
    }

    let conflictMoved = false;
    for (const [filePath, conflict] of Object.entries(this.persistedConflictsByPath)) {
      const movedPath = getMovedPath(filePath);
      if (movedPath === null) continue;
      delete this.persistedConflictsByPath[filePath];
      this.persistedConflictsByPath[movedPath] = conflict;
      conflictMoved = true;
    }
    if (conflictMoved) this.emitPersistedConflictsChange();
  }

  /** What can be undone and redone now. Empty while a conflict is open. */
  getUndoState(filePath: string): UndoState {
    const state = this.fileSyncStates.get(filePath);
    return state && !state.conflict && this.isHistoryCurrent(state)
      ? state.history.state
      : EMPTY_UNDO_STATE;
  }

  /** Undo the last change, or every change back to `stepId`. */
  undo(file: TFile, stepId?: number) {
    this.restoreFromHistory(file, (history, current) => history.undo(current, stepId));
  }

  redo(file: TFile, stepId?: number) {
    this.restoreFromHistory(file, (history, current) => history.redo(current, stepId));
  }

  async resolveConflict(filePath: string, strategy: ConflictResolutionStrategy): Promise<void> {
    const state = this.fileSyncStates.get(filePath) ?? this.getOrHydrateConflictState(filePath);
    if (!state || !state.conflict || strategy === 'keep-paused') {
      return;
    }

    const file = await this.options.getFileByPath(filePath);
    if (!file) {
      return;
    }

    const localSerialized = this.safeSerializeCurrentSnapshot(state);
    if (!localSerialized) {
      return;
    }

    if (strategy === 'use-remote') {
      await this.resolveUsingRemote(filePath, file, state, localSerialized);
      return;
    }

    await this.resolveByRetryingLocal(filePath, file, state, localSerialized);
  }

  clearState(filePath: string) {
    this.fileSyncStates.delete(filePath);
  }

  dispose() {
    this.fileSyncStates.clear();
  }

  // Undo is a normal write, so it has the same protection against outside changes.
  private restoreFromHistory(
    file: TFile,
    restore: (history: BudgetUndoHistory, current: BudgetData) => BudgetData | null
  ) {
    const state = this.fileSyncStates.get(file.path);
    if (!state || state.conflict || !this.isHistoryCurrent(state)) {
      return;
    }

    const restored = restore(state.history, state.queue.current);
    if (!restored) {
      return;
    }

    state.queue.apply(restored);
    state.historyContent = this.safeSerializeCurrentSnapshot(state);
    this.emitSnapshotChange(file.path);
    void this.flushBudgetFileWrites(file, state);
  }

  private isHistoryCurrent(state: FileSyncState): boolean {
    return state.flushInProgress
      || state.queue.hasPendingWork
      || state.historyContent === state.baseContent;
  }

  private recordUndoStep(state: FileSyncState, before: BudgetData, after: BudgetData, movedRowTo?: number) {
    try {
      const { serializeBudget } = this.options;
      const beforeContent = serializeBudget(before);
      state.historyContent = serializeBudget(after);
      if (movedRowTo !== undefined) {
        state.history.followMove(before, after, movedRowTo);
        return;
      }
      // A new pane width is saved in the note too, but it is not a step.
      if (serializeBudget({ ...after, layout: before.layout }) !== beforeContent) {
        state.history.record(describeBudgetChange(before, after), before);
      }
    } catch {
      state.historyContent = null;
      state.history.clear();
    }
  }

  private getOrCreateFileState(
    filePath: string,
    initialData: BudgetData,
    sourceContent: string
  ): FileSyncState {
    const existing = this.fileSyncStates.get(filePath) ?? this.getOrHydrateConflictState(filePath);
    if (existing) {
      this.reconcileExistingFileState(filePath, existing, initialData, sourceContent);
      return existing;
    }

    const state: FileSyncState = {
      queue: new LatestWriteQueue(initialData),
      flushInProgress: false,
      flushDone: Promise.resolve(),
      baseContent: sourceContent,
      conflict: null,
      history: new BudgetUndoHistory(),
      historyContent: null
    };
    this.fileSyncStates.set(filePath, state);
    return state;
  }

  private reconcileExistingFileState(
    filePath: string,
    state: FileSyncState,
    sourceData: BudgetData,
    sourceContent: string
  ) {
    // Never rebase queue state while a write is active.
    if (state.flushInProgress) {
      return;
    }

    const sourceMatchesLocalSnapshot = this.doesSourceMatchLocalSnapshot(state, sourceContent);

    if (state.conflict) {
      this.syncConflictWithSource(filePath, state, sourceContent);
      return;
    }

    if (state.queue.hasPendingWork) {
      // Keep unsaved local edits as the source of truth while pending.
      if (sourceMatchesLocalSnapshot) {
        state.queue = new LatestWriteQueue(sourceData);
        state.baseContent = sourceContent;
      }
      return;
    }

    state.queue.syncFromSource(sourceData);
    state.baseContent = sourceContent;
  }

  private doesSourceMatchLocalSnapshot(state: FileSyncState, sourceContent: string): boolean {
    try {
      return this.options.serializeBudget(state.queue.current) === sourceContent;
    } catch {
      return false;
    }
  }

  private flushBudgetFileWrites(file: TFile, state: FileSyncState): Promise<void> {
    if (!state.flushInProgress && !state.conflict) {
      state.flushDone = this.writePendingChanges(file, state);
    }
    return state.flushDone;
  }

  private async writePendingChanges(file: TFile, state: FileSyncState): Promise<void> {
    state.flushInProgress = true;
    let success = true;
    while (success && state.queue.hasPendingWork && !state.conflict) {
      success = await state.queue.flush(
        (snapshot) => this.writeSnapshot(file, state, snapshot),
        () => this.emitSnapshotChange(file.path)
      );
    }
    state.flushInProgress = false;
  }

  private async writeSnapshot(file: TFile, state: FileSyncState, snapshot: BudgetData): Promise<void> {
    const nextSerialized = this.options.serializeBudget(snapshot);
    try {
      await this.options.changeFile(file, (current) => {
        if (shouldAbortWriteForExternalChange(state.baseContent, current, nextSerialized)) {
          throw new ExternalChangeError(current);
        }
        return nextSerialized;
      });
    } catch (error) {
      if (error instanceof ExternalChangeError) {
        this.latchConflict(file.path, file, state, error.content, nextSerialized, state.baseContent);
      } else {
        // The change stays in memory and goes out with the next one.
        console.error('Failed to write budget file:', error);
        this.options.onWriteError?.(file, error);
      }
      throw error;
    }
    state.baseContent = nextSerialized;
  }

  private getOrHydrateConflictState(filePath: string): FileSyncState | null {
    const existing = this.fileSyncStates.get(filePath);
    if (existing) {
      return existing;
    }

    const persisted = this.persistedConflictsByPath[filePath];
    if (!persisted) {
      return null;
    }

    const parsedPending = this.options.parseBudget(persisted.pendingLocalSerialized);
    if (!parsedPending || parsedPending.type !== 'budget') {
      this.clearPersistedConflict(filePath);
      return null;
    }

    const hydrated: FileSyncState = {
      queue: new LatestWriteQueue(parsedPending),
      flushInProgress: false,
      flushDone: Promise.resolve(),
      baseContent: persisted.baseContentAtConflict,
      conflict: cloneConflict(persisted),
      history: new BudgetUndoHistory(),
      historyContent: null
    };
    this.fileSyncStates.set(filePath, hydrated);
    return hydrated;
  }

  private syncConflictPendingLocalSnapshot(
    filePath: string,
    state: FileSyncState,
    latestData: BudgetData
  ) {
    if (!state.conflict) return;

    let pendingLocalSerialized: string;
    try {
      pendingLocalSerialized = this.options.serializeBudget(latestData);
    } catch {
      return;
    }

    if (state.conflict.pendingLocalSerialized === pendingLocalSerialized) {
      return;
    }

    state.conflict = {
      ...state.conflict,
      pendingLocalSerialized
    };
    this.persistConflict(filePath, state.conflict);
    this.emitSnapshotChange(filePath);
  }

  private syncConflictWithSource(filePath: string, state: FileSyncState, sourceContent: string) {
    if (!state.conflict) return;

    const parsedRemote = this.options.parseBudget(sourceContent);
    const remoteContentParsable = Boolean(parsedRemote && parsedRemote.type === 'budget');
    if (
      state.conflict.latestRemoteContent === sourceContent
      && state.conflict.remoteContentParsable === remoteContentParsable
    ) {
      return;
    }

    state.conflict = {
      ...state.conflict,
      latestRemoteContent: sourceContent,
      remoteContentParsable
    };
    this.persistConflict(filePath, state.conflict);
    this.emitSnapshotChange(filePath);
  }

  private safeSerializeCurrentSnapshot(state: FileSyncState): string | null {
    try {
      return this.options.serializeBudget(state.queue.current);
    } catch {
      return null;
    }
  }

  private async resolveUsingRemote(
    filePath: string,
    file: TFile,
    state: FileSyncState,
    localSerialized: string
  ): Promise<void> {
    const currentContent = await this.options.readFile(file);
    const parsedRemote = this.options.parseBudget(currentContent);

    if (!parsedRemote || parsedRemote.type !== 'budget') {
      this.latchConflict(
        filePath,
        file,
        state,
        currentContent,
        localSerialized,
        state.baseContent
      );
      return;
    }

    state.queue = new LatestWriteQueue(parsedRemote);
    state.baseContent = currentContent;
    state.conflict = null;
    this.clearPersistedConflict(filePath);
    this.emitSnapshotChange(filePath);
  }

  private async resolveByRetryingLocal(
    filePath: string,
    file: TFile,
    state: FileSyncState,
    localSerialized: string
  ): Promise<void> {
    if (!state.conflict) {
      return;
    }

    const expectedContent = state.conflict.remoteContentAtConflict;
    try {
      await this.options.changeFile(file, (current) => {
        if (current !== expectedContent) throw new ExternalChangeError(current);
        return localSerialized;
      });
    } catch (error) {
      if (!(error instanceof ExternalChangeError)) throw error;
      this.latchConflict(filePath, file, state, error.content, localSerialized, state.baseContent);
      return;
    }

    const parsedLocal = this.options.parseBudget(localSerialized);
    if (parsedLocal && parsedLocal.type === 'budget') {
      state.queue = new LatestWriteQueue(parsedLocal);
    }
    state.baseContent = localSerialized;
    state.conflict = null;
    this.clearPersistedConflict(filePath);
    this.emitSnapshotChange(filePath);
  }

  private latchConflict(
    filePath: string,
    file: TFile,
    state: FileSyncState,
    remoteContent: string,
    pendingLocalSerialized: string,
    baseContentAtConflict: string
  ) {
    const parsedRemote = this.options.parseBudget(remoteContent);
    const conflict: BudgetWriteConflict = {
      reason: 'external-content-diverged',
      remoteContentParsable: Boolean(parsedRemote && parsedRemote.type === 'budget'),
      localEditsPreserved: true,
      pendingLocalSerialized,
      remoteContentAtConflict: remoteContent,
      latestRemoteContent: remoteContent,
      baseContentAtConflict,
      detectedAt: Date.now()
    };

    state.conflict = conflict;
    this.persistConflict(filePath, conflict);
    if (this.options.onConflict) {
      this.options.onConflict(file, cloneConflict(conflict));
    }
    this.emitSnapshotChange(filePath);
  }

  private persistConflict(filePath: string, conflict: BudgetWriteConflict) {
    this.persistedConflictsByPath[filePath] = cloneConflict(conflict);
    this.emitPersistedConflictsChange();
  }

  private clearPersistedConflict(filePath: string) {
    if (!this.persistedConflictsByPath[filePath]) {
      return;
    }
    delete this.persistedConflictsByPath[filePath];
    this.emitPersistedConflictsChange();
  }

  private emitPersistedConflictsChange() {
    if (!this.options.onPersistedConflictsChange) {
      return;
    }
    this.options.onPersistedConflictsChange(clonePersistedConflicts(this.persistedConflictsByPath));
  }

  private emitSnapshotChange(filePath: string) {
    if (!this.options.onSnapshotChange) {
      return;
    }
    this.options.onSnapshotChange(filePath);
  }
}

function cloneConflict(conflict: BudgetWriteConflict): BudgetWriteConflict {
  return { ...conflict };
}

function clonePersistedConflicts(
  conflicts: PersistedBudgetConflictsByPath
): PersistedBudgetConflictsByPath {
  const next: PersistedBudgetConflictsByPath = {};
  for (const [filePath, conflict] of Object.entries(conflicts)) {
    next[filePath] = cloneConflict(conflict);
  }
  return next;
}
