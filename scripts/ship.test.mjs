import { describe, expect, it } from 'vitest';
import { findCliError, findVaultName, planSteps, readErrors, readStartup, readSyncStatus } from './ship.mjs';

describe('ship script', () => {
  it('finds the vault name by path', () => {
    const text = 'First\t/notes/first\nSecond Vault\t/notes/second vault\n';
    expect(findVaultName(text, '/notes/second vault/')).toBe('Second Vault');
    expect(findVaultName(text, '/notes')).toBeNull();
  });

  it('counts only errors that ran through this plugin', () => {
    const text = [
      '13:39:31 Uncaught Error: First', 'Error: First', '    at open (plugin:budgetbase:1:39)', '',
      '13:39:32 Error: Second', 'Error: Second', '    at other (plugin:another:1:97)'
    ].join('\n');
    const { own, others } = readErrors(text);
    expect(own).toHaveLength(1);
    expect(own[0]).toContain('First');
    expect(others).toBe(1);
    expect(readErrors('No errors captured.')).toEqual({ own: [], others: 0 });
  });

  it('reads the startup time', () => {
    expect(readStartup('- Total startup time: 6,000ms\n  - BudgetBase (0.1.0): 10ms')).toEqual({ plugin: '10 ms', total: '6,000 ms' });
    expect(readStartup('- Total startup time: 6,000ms')).toBeNull();
  });

  it('reads the sync status', () => {
    expect(readSyncStatus('status: synced\nvault: Notes')).toBe('synced');
    expect(readSyncStatus('')).toBe('unknown');
  });

  it('finds errors in the text, because the CLI always exits with 0', () => {
    expect(findCliError('Error: Plugin "x" not found.')).toContain('not found');
    expect(findCliError('')).toBe('no answer in time');
    expect(findCliError('Reloaded: budgetbase')).toBeNull();
    expect(findCliError('13:39:31 Uncaught Error: First\nError: First')).toBeNull();
  });

  it('raises the version before the build, and only when asked', () => {
    const names = (options) => planSteps(options).map(({ name }) => name);
    expect(names({ bump: false })).not.toContain('Raise the version');
    expect(names({ bump: true }).indexOf('Raise the version')).toBeLessThan(names({ bump: true }).indexOf('Build'));
  });
});
