// Starts, stops and talks to a second Obsidian that shares nothing with the real one:
// own profile, own HOME (so an own CLI socket), own vault.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runCli } from './cli.mjs';
import { installPageHelpers } from './page-helpers.mjs';
import { writeBenchVault } from './vault.mjs';

const APP = '/Applications/Obsidian.app';
const REAL_PROFILE = path.join(os.homedir(), 'Library', 'Application Support', 'obsidian');
// A short path: the CLI socket goes in HOME, and a socket path has a length limit.
const ROOT = path.join(os.homedir(), '.cache', 'budgetbase-bench');
const PROFILE = path.join(ROOT, 'profile');
const HOME = path.join(ROOT, 'home');
const VAULT_NAME = 'bench';
export const VAULT = path.join(ROOT, VAULT_NAME);
export const PLUGIN_DIR = path.join(VAULT, '.obsidian', 'plugins', 'budgetbase');
const PLUGIN_FILES = ['main.js', 'manifest.json', 'styles.css'];
const PHONE = { width: 466, height: 678, deviceScaleFactor: 2, mobile: true };

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function withLimit(promise, ms, what) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} took longer than ${ms / 1000} s`)), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

async function waitFor(what, test, ms = 20000) {
  const end = Date.now() + ms;
  let lastError;
  while (Date.now() < end) {
    try {
      const value = await test();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(200);
  }
  throw new Error(`${what} did not happen in ${ms / 1000} s${lastError ? ` (${lastError.message})` : ''}`);
}

/** Only processes of the Obsidian app that run on the bench profile. */
function benchPids() {
  return execFileSync('ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8', maxBuffer: 1 << 26 })
    .split('\n')
    .filter((line) => line.includes(`${APP}/Contents/`) && line.includes(`--user-data-dir=${PROFILE}`))
    .map((line) => Number(line.trim().split(' ')[0]));
}

export const isRunning = () => benchPids().length > 0;

export async function stop() {
  const kill = (signal) => benchPids().forEach((pid) => {
    try { process.kill(pid, signal); } catch { /* already gone */ }
  });
  kill('SIGTERM');
  try {
    await waitFor('Stop', () => !isRunning(), 5000);
  } catch {
    kill('SIGKILL');
    await waitFor('Stop', () => !isRunning(), 5000);
  }
}

function copyAppVersion(wanted) {
  const versions = fs.readdirSync(REAL_PROFILE)
    .map((name) => name.match(/^obsidian-(\d+)\.(\d+)\.(\d+)\.asar$/))
    .filter(Boolean)
    .sort((a, b) => b[1] - a[1] || b[2] - a[2] || b[3] - a[3])
    .map(([file]) => file);
  const file = wanted ? `obsidian-${wanted}.asar` : versions[0];
  if (!versions.includes(file)) {
    throw new Error(`No ${file ?? 'Obsidian version'} here. Found: ${versions.join(', ') || 'none'}`);
  }
  for (const name of fs.readdirSync(PROFILE)) {
    if (name.endsWith('.asar') && name !== file) fs.rmSync(path.join(PROFILE, name));
  }
  if (!fs.existsSync(path.join(PROFILE, file))) {
    fs.copyFileSync(path.join(REAL_PROFILE, file), path.join(PROFILE, file));
  }
}

export function copyPlugin(from) {
  fs.mkdirSync(PLUGIN_DIR, { recursive: true });
  for (const name of PLUGIN_FILES) fs.copyFileSync(path.join(from, name), path.join(PLUGIN_DIR, name));
}

export async function start({ version, phone = false, pluginFrom }) {
  await stop();
  for (const dir of [PROFILE, HOME]) fs.mkdirSync(dir, { recursive: true });
  copyAppVersion(version);
  writeBenchVault(VAULT);
  copyPlugin(pluginFrom);
  fs.writeFileSync(path.join(PROFILE, 'obsidian.json'), JSON.stringify({
    vaults: { aaaabbbbccccdddd: { path: VAULT, ts: 1700000000000, open: true } },
    updateDisabled: true,
    cli: true
  }));
  fs.rmSync(path.join(PROFILE, 'DevToolsActivePort'), { force: true });

  execFileSync('open', [
    '-g', '-n', '-a', APP, '--env', `HOME=${HOME}`, '--args',
    `--user-data-dir=${PROFILE}`,
    '--remote-debugging-port=0',
    '--use-mock-keychain',
    // Without these a covered window gets no animation frames, and tabs open late.
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling'
  ]);

  const app = await waitFor('Start', connect, 30000);
  await app.page(async (b) => {
    if (!app.plugins.isEnabled()) await app.plugins.setEnable(true);
    await b.until(() => b.plugin());
    await b.closeModals();
  });
  if (app.isMobile !== phone) await app.setPhone(phone);
  return app;
}

async function openSocket() {
  if (typeof WebSocket === 'undefined') throw new Error('The bench needs Node 22 or newer');
  const port = fs.readFileSync(path.join(PROFILE, 'DevToolsActivePort'), 'utf8').split('\n')[0];
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const target = targets.find(({ type, url }) => type === 'page' && url.startsWith('app://obsidian.md/index.html'));
  if (!target) throw new Error('No Obsidian window yet');

  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await withLimit(new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error('No connection to the window'));
  }), 3000, 'The connection');

  let nextId = 0;
  const waiting = new Map();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    waiting.get(message.id)?.(message);
    waiting.delete(message.id);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++nextId;
    waiting.set(id, ({ error, result }) => (error ? reject(new Error(error.message)) : resolve(result)));
    socket.send(JSON.stringify({ id, method, params }));
  });
  return { send, close: () => socket.close() };
}

/** Connects to the running bench, and refuses any other vault. */
export async function connect() {
  if (!isRunning()) throw new Error('The bench is not running. Start it with: make bench-start');
  let socket = await openSocket();

  const evaluate = async (expression, ms = 15000) => {
    const { exceptionDetails, result } = await withLimit(
      socket.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }),
      ms, 'The page script'
    );
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description?.split('\n')[0] ?? exceptionDetails.text);
    }
    return result.value;
  };

  const app = {
    isMobile: false,
    evaluate,
    send: (method, params) => withLimit(socket.send(method, params), 10000, method),
    /** Runs a function inside Obsidian. It gets the helpers and the arguments, nothing else. */
    page: (fn, ...args) => evaluate(
      `(${fn})(window.budgetBench${args.map((arg) => `, ${JSON.stringify(arg)}`).join('')})`
    ),
    close: () => socket.close(),
    /** Obsidian loads again in its phone form. */
    async setPhone(on) {
      evaluate(`app.emulateMobile(${on})`).catch(() => {});
      await sleep(1500);
      socket.close();
      socket = await waitFor('Reload', async () => {
        const next = await openSocket();
        socket = next;
        return await isReady() && next;
      });
      await prepare();
    }
  };

  const isReady = () => evaluate(
    'Boolean(window.app?.workspace?.layoutReady && (app.plugins.plugins.budgetbase || !app.plugins.isEnabled()))', 3000
  );

  const prepare = async () => {
    const base = await evaluate('app.vault.adapter.getBasePath()');
    if (base !== VAULT) throw new Error('This is not the bench vault, so the bench stops here');
    await evaluate(`(${installPageHelpers})()`);
    app.isMobile = await evaluate('app.isMobile');
    // The window is behind other windows. Focus and blur must work as if it was in front.
    await socket.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    if (app.isMobile) {
      await socket.send('Emulation.setDeviceMetricsOverride', PHONE);
    } else {
      // The page keeps the phone size until the window really gets another size.
      await waitFor('A wide window', () => evaluate(`(() => {
        if (innerWidth >= 1000) return true;
        const { width } = electronWindow.getBounds();
        electronWindow.setBounds({ width: width === 1280 ? 1281 : 1280, height: 860 });
      })()`), 5000);
    }
  };

  if (!await isReady()) {
    socket.close();
    throw new Error('Obsidian is still loading');
  }
  await prepare();
  return app;
}

/** The Obsidian CLI against the bench. It cannot reach the real app: the socket is in HOME. */
export async function cli(...args) {
  if (!isRunning() || !fs.existsSync(path.join(HOME, '.obsidian-cli.sock'))) {
    throw new Error('The bench is not running, or its CLI is off');
  }
  return runCli([`vault=${VAULT_NAME}`, ...args], {
    command: path.join(APP, 'Contents', 'MacOS', 'obsidian-cli'),
    env: { ...process.env, HOME }
  });
}

export async function reloadPlugin(app) {
  await app.page(async (b) => {
    await b.reloadPlugin();
  });
}

/** A clean start for each check: the first notes, no plugin data, one plain tab. */
export async function reset(app) {
  await app.page(async (b) => {
    await b.onlyPlainTab();
    await app.plugins.disablePlugin('budgetbase');
    b.clearPluginStorage();
  });
  writeBenchVault(VAULT);
  fs.rmSync(path.join(PLUGIN_DIR, 'data.json'), { force: true });
  await app.page(async (b) => {
    await b.vaultReady();
    await app.plugins.enablePlugin('budgetbase');
    await b.onlyPlainTab();
  });
}
