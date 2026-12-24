import { describe, expect, it } from 'vitest';
import { DeviceStorage } from './deviceStorage';
import type { BudgetWriteConflict } from './services/budgetPersistence';

const CONFLICT: BudgetWriteConflict = {
  reason: 'external-content-diverged',
  remoteContentParsable: true,
  localEditsPreserved: true,
  pendingLocalSerialized: 'local',
  remoteContentAtConflict: 'remote',
  latestRemoteContent: 'remote',
  baseContentAtConflict: 'base',
  detectedAt: 1
};

function setup() {
  const values = new Map<string, unknown>();
  return new DeviceStorage({
    loadLocalStorage: (key) => values.get(key) ?? null,
    saveLocalStorage: (key, value) => { values.set(key, value); }
  });
}

describe('device storage', () => {
  it('starts with the synced zoom and then keeps its own', () => {
    const storage = setup();
    expect(storage.loadMobileUiScale(undefined)).toBe(1);
    expect(storage.loadMobileUiScale(0.5)).toBe(0.5);
    storage.saveMobileUiScale(0.8);
    expect(storage.loadMobileUiScale(0.5)).toBe(0.8);
  });

  it('takes the synced conflicts once and drops damaged ones', () => {
    const storage = setup();
    const synced = { 'a.md': CONFLICT, 'b.md': { reason: 'other' } };
    expect(storage.loadConflicts(synced)).toEqual({ 'a.md': CONFLICT });
    storage.saveConflicts({});
    expect(storage.loadConflicts(synced)).toEqual({});
  });
});
