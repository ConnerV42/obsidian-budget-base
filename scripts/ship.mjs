#!/usr/bin/env node
// One command for: check, build, copy to the vault, reload the plugin, wait for Sync.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { runCli } from './bench/cli.mjs';
import { main as bumpVersion } from './bump-manifest-version.mjs';
import { buildPluginDir, resolveVaultPath, verifyPluginCopy } from './verify-plugin-copy.mjs';

const PLUGIN_ID = 'budgetbase';
const PLUGIN_FILES = ['main.js', 'manifest.json', 'styles.css'];
const SYNC_LIMIT_MS = 120000;
const SYNC_POLL_MS = 3000;

const HELP = `Usage: node scripts/ship.mjs [--bump] [--dry-run]

Runs the tests, lint and type check, builds, copies the plugin to your vault,
reloads it in Obsidian, and waits until Obsidian Sync has sent it.

  --bump      Raise the patch version in manifest.json first
  --dry-run   Only print the steps
`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** `obsidian vaults verbose` prints one vault per line: name, tab, path. */
export function findVaultName(text, vaultPath) {
  const wanted = path.resolve(vaultPath);
  for (const line of text.split('\n')) {
    const tab = line.indexOf('\t');
    if (tab > 0 && path.resolve(line.slice(tab + 1).trim()) === wanted) return line.slice(0, tab).trim();
  }
  return null;
}

/** `dev:errors` starts each error with a time. Only errors that ran through this plugin count. */
export function readErrors(text) {
  const errors = text.split(/^(?=\d{2}:\d{2}:\d{2} )/m).filter((part) => /^\d{2}:\d{2}:\d{2} /.test(part));
  const own = errors.filter((error) => error.includes(`plugin:${PLUGIN_ID}`)).map((error) => error.trim());
  return { own, others: errors.length - own.length };
}

/** From `dev:startup`: the time this plugin and the whole app took at the last start. */
export function readStartup(text) {
  const plugin = text.match(/BudgetBase \([^)]*\): ([\d,]+)ms/)?.[1];
  const total = text.match(/Total startup time: ([\d,]+)ms/)?.[1];
  return plugin && total ? { plugin: `${plugin} ms`, total: `${total} ms` } : null;
}

export function readSyncStatus(text) {
  return text.match(/^status: (.+)$/m)?.[1].trim() ?? 'unknown';
}

/** The CLI always exits with 0, so the text decides. An empty answer means it did not answer in time. */
export function findCliError(text) {
  if (!text) return 'no answer in time';
  // Only the first line: the answer of dev:errors holds the errors of the app.
  const [firstLine] = text.split('\n');
  return /^(Error:|Vault not found|The CLI is unable to find Obsidian)/.test(firstLine) ? firstLine : null;
}

function runNpm(...args) {
  return new Promise((resolve) => {
    const child = spawn('npm', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('error', (error) => resolve({ ok: false, output: error.message }));
    child.on('close', (code) => resolve({ ok: code === 0, output }));
  });
}

async function runChecks() {
  const checks = { Tests: ['test'], Lint: ['run', 'lint'], Types: ['run', 'typecheck'] };
  const results = await Promise.all(Object.entries(checks).map(async ([name, args]) => ({ name, ...await runNpm(...args) })));
  const failed = results.filter(({ ok }) => !ok);
  if (failed.length) {
    throw new Error(failed.map(({ name, output }) => `${name} failed\n${output.trim().split('\n').slice(-30).join('\n')}`).join('\n\n'));
  }
  return 'all three passed';
}

async function build() {
  const { ok, output } = await runNpm('run', 'build');
  if (!ok) throw new Error(output.trim());
  return `version ${JSON.parse(fs.readFileSync('manifest.json', 'utf8')).version}`;
}

function copyToVault() {
  const vaultPath = resolveVaultPath();
  if (!fs.existsSync(path.join(vaultPath, '.obsidian'))) throw new Error('No vault there. Set its path in .vault-path');
  const pluginDir = buildPluginDir(vaultPath, PLUGIN_ID);
  fs.mkdirSync(pluginDir, { recursive: true });
  for (const name of PLUGIN_FILES) fs.copyFileSync(name, path.join(pluginDir, name));

  const failed = verifyPluginCopy({ pluginDir }).checks.filter(({ ok }) => !ok);
  if (failed.length) throw new Error(failed.map(({ name, detail }) => `${name}: ${detail}`).join('\n'));
  return 'copied, and the copy is the same as the build';
}

let vaultName;
async function obsidian(...args) {
  const text = await runCli(vaultName ? [`vault=${vaultName}`, ...args] : args);
  const error = findCliError(text);
  if (error) throw new Error(`obsidian ${args[0]}: ${error}`);
  return text;
}

async function reloadPlugin() {
  vaultName = findVaultName(await obsidian('vaults', 'verbose'), resolveVaultPath());
  if (!vaultName) throw new Error('Obsidian does not know the vault in .vault-path');
  // A plugin reload does not clear the old errors.
  await obsidian('dev:errors', 'clear');
  const text = await obsidian('plugin:reload', `id=${PLUGIN_ID}`);
  if (!text.includes(`Reloaded: ${PLUGIN_ID}`)) throw new Error(text);
  await sleep(1500);
  const { own, others } = readErrors(await obsidian('dev:errors'));
  if (own.length) throw new Error(`BudgetBase has errors after the reload\n${own.join('\n')}`);
  return others ? `reloaded, no errors from BudgetBase (${others} from elsewhere)` : 'reloaded, no errors';
}

async function reportStartup() {
  const startup = readStartup(await obsidian('dev:startup'));
  return startup ? `${startup.plugin} of ${startup.total} when Obsidian last started` : 'not known yet';
}

/** Right after the copy the status can still be the old "synced", so it must hold for two looks. */
async function waitForSync() {
  const end = Date.now() + SYNC_LIMIT_MS;
  let status = 'unknown';
  for (let inARow = 0; Date.now() < end;) {
    await sleep(SYNC_POLL_MS);
    const text = await obsidian('sync:status');
    if (text.includes('Sync is not set up')) return 'Sync is not set up for this vault, so there is nothing to wait for';
    status = readSyncStatus(text);
    inARow = status === 'synced' ? inARow + 1 : 0;
    if (inARow === 2) return 'sent. Open Obsidian on the phone now, and wait until it says synced too';
  }
  throw new Error(`Sync still says "${status}" after ${SYNC_LIMIT_MS / 1000} s. The plugin works on this computer; the phone gets it when Sync is done`);
}

export function planSteps({ bump }) {
  return [
    { name: 'Tests, lint and type check, at the same time', run: runChecks },
    ...(bump ? [{ name: 'Raise the version', run: () => `now ${bumpVersion([])}` }] : []),
    { name: 'Build', run: build },
    { name: 'Copy to the vault', run: copyToVault },
    { name: 'Reload the plugin and look for errors', run: reloadPlugin },
    { name: 'Startup time', run: reportStartup },
    { name: 'Wait for Obsidian Sync', run: waitForSync }
  ];
}

async function main() {
  const { values } = parseArgs({
    options: { bump: { type: 'boolean' }, 'dry-run': { type: 'boolean' }, help: { type: 'boolean', short: 'h' } }
  });
  if (values.help) {
    console.log(HELP);
    return;
  }

  process.chdir(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
  const steps = planSteps({ bump: values.bump });
  for (const [index, { name, run }] of steps.entries()) {
    const title = `${index + 1}/${steps.length} ${name}`;
    if (values['dry-run']) {
      console.log(title);
      continue;
    }
    console.log(`… ${title}`);
    try {
      console.log(`✅ ${await run()}`);
    } catch (error) {
      console.error(`❌ Stopped at "${name}": ${error.message}`);
      process.exit(1);
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
