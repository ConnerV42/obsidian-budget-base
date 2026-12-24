import type { App } from 'obsidian';
import { DEFAULT_MOBILE_UI_SCALE, normalizeMobileUiScale } from './mobileUiScale';
import type { BudgetWriteConflict, PersistedBudgetConflictsByPath } from './services/budgetPersistence';

/**
 * What belongs to one device. Obsidian Sync copies `data.json`, so there the phone and the computer
 * overwrite each other's zoom and each other's unsaved edits.
 */
const MOBILE_UI_SCALE_KEY = 'budgetbase:mobile-ui-scale';
const CONFLICTS_KEY = 'budgetbase:conflicts';

type LocalStorage = Pick<App, 'loadLocalStorage' | 'saveLocalStorage'>;

export class DeviceStorage {
  constructor(private readonly storage: LocalStorage) {}

  /** `syncedScale` is the value that versions before 0.1.25 kept in `data.json`. */
  loadMobileUiScale(syncedScale: unknown): number {
    const stored: unknown = this.storage.loadLocalStorage(MOBILE_UI_SCALE_KEY);
    const scale = typeof stored === 'number' ? stored : syncedScale;
    return typeof scale === 'number' ? normalizeMobileUiScale(scale) : DEFAULT_MOBILE_UI_SCALE;
  }

  saveMobileUiScale(scale: number) {
    this.storage.saveLocalStorage(MOBILE_UI_SCALE_KEY, scale);
  }

  /** `syncedConflicts` comes from `data.json` and is used once per device. */
  loadConflicts(syncedConflicts: unknown): PersistedBudgetConflictsByPath {
    const stored: unknown = this.storage.loadLocalStorage(CONFLICTS_KEY);
    if (isRecord(stored)) return normalizeConflicts(stored);

    const conflicts = normalizeConflicts(syncedConflicts);
    this.saveConflicts(conflicts);
    return conflicts;
  }

  saveConflicts(conflicts: PersistedBudgetConflictsByPath) {
    this.storage.saveLocalStorage(CONFLICTS_KEY, conflicts);
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function normalizeConflicts(value: unknown): PersistedBudgetConflictsByPath {
  if (!isRecord(value)) return {};
  return Object.fromEntries(
    Object.entries(value).filter((entry): entry is [string, BudgetWriteConflict] => isBudgetWriteConflict(entry[1]))
  );
}

function isBudgetWriteConflict(value: unknown): value is BudgetWriteConflict {
  return isRecord(value)
    && value.reason === 'external-content-diverged'
    && typeof value.remoteContentParsable === 'boolean'
    && value.localEditsPreserved === true
    && typeof value.pendingLocalSerialized === 'string'
    && typeof value.remoteContentAtConflict === 'string'
    && typeof value.latestRemoteContent === 'string'
    && typeof value.baseContentAtConflict === 'string'
    && typeof value.detectedAt === 'number';
}
