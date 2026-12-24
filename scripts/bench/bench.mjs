#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { cli, connect, copyPlugin, isRunning, PLUGIN_DIR, reloadPlugin, reset, start, stop, VAULT } from './app.mjs';
import { benchMonths } from './vault.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const CHECKS = path.join(HERE, 'checks');

const HELP = `Usage: node scripts/bench/bench.mjs <command>

A second Obsidian with its own profile, vault and CLI. It never touches your vault.

  start [--app 1.16.2] [--phone]  Start it (newest downloaded version by default)
  stop                            Stop it
  reset                           Put the made-up notes back and install the build of this repo
  install [dir]                   Install main.js, manifest.json and styles.css, then reload the plugin
  test [name...]                  Run the checks: ${fs.readdirSync(CHECKS).map((name) => name.replace('.mjs', '')).join(', ')}
  cli <args...>                   Run an Obsidian CLI command in it
  shot <file.png>                 Save a picture of the window
  eval <js>                       Run a script in it, for example: eval "return b.tabs()"
`;

async function runChecks(app, names) {
  const known = fs.readdirSync(CHECKS).map((name) => name.replace('.mjs', ''));
  const unknown = names.filter((name) => !known.includes(name));
  if (unknown.length) throw new Error(`No check named ${unknown.join(', ')}. Known: ${known.join(', ')}`);

  const checks = [];
  for (const name of names.length ? names : known) {
    checks.push({ name, ...(await import(`./checks/${name}.mjs`)).default });
  }
  // Changing to the phone form loads Obsidian again, so those checks go last.
  checks.sort((a, b) => Number(Boolean(a.phone)) - Number(Boolean(b.phone)));

  const wasPhone = app.isMobile;
  const months = benchMonths();
  const paths = Object.fromEntries(Object.entries(months).map(([key, month]) => [key, `budget/${month}-budget.md`]));
  let failed = 0;
  let passed = 0;

  for (const { name, about, seconds, phone = false, run } of checks) {
    console.log(`\n${name}: ${about}`);
    const startedAt = Date.now();

    /** `actual` and `wanted` can be functions. An error counts as a failure, and the check goes on. */
    const expect = async (what, wanted, actual) => {
      let got;
      let goal = wanted;
      try {
        got = typeof actual === 'function' ? await actual() : actual;
        if (typeof wanted === 'function') goal = await wanted(got);
      } catch (error) {
        got = `error: ${error.message}`;
      }
      const ok = isDeepStrictEqual(got, goal);
      if (ok) passed += 1;
      else failed += 1;
      console.log(`  ${ok ? '✅' : '❌'} ${what}`);
      if (!ok) console.log(`       expected ${JSON.stringify(goal)}\n       got      ${JSON.stringify(got)}`);
    };

    let timer;
    const limit = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`stopped after ${seconds} s`)), seconds * 1000);
    });
    try {
      await Promise.race([limit, (async () => {
        if (app.isMobile !== phone) await app.setPhone(phone);
        await reset(app);
        await run({
          app, cli, expect, months, paths,
          page: app.page,
          settingsFile: path.join(PLUGIN_DIR, 'data.json'),
          readNote: (note) => fs.readFileSync(path.join(VAULT, note), 'utf8')
        });
      })()]);
    } catch (error) {
      failed += 1;
      console.log(`  ❌ The check could not finish: ${error.message}`);
    } finally {
      clearTimeout(timer);
    }
    console.log(`  ${((Date.now() - startedAt) / 1000).toFixed(1)} s`);
  }

  if (app.isMobile !== wasPhone) await app.setPhone(wasPhone);
  await reset(app);
  console.log(`\n${failed ? '❌' : '✅'} ${passed} passed, ${failed} failed`);
  return failed === 0;
}

async function withApp(run) {
  const app = await connect();
  try {
    return await run(app);
  } finally {
    app.close();
  }
}

const COMMANDS = {
  async start(args) {
    const { values } = parseArgs({ args, options: { app: { type: 'string' }, phone: { type: 'boolean' } } });
    const app = await start({ version: values.app, phone: values.phone, pluginFrom: REPO });
    const state = await app.evaluate('`Obsidian ${require("electron").ipcRenderer.sendSync("version")}, BudgetBase ${app.plugins.plugins.budgetbase?.manifest.version}`');
    app.close();
    console.log(`✅ Bench started: ${state}${values.phone ? ', phone form' : ''}`);
  },
  async stop() {
    await stop();
    console.log('✅ Bench stopped');
  },
  async reset() {
    if (!isRunning()) {
      await COMMANDS.start([]);
      return;
    }
    copyPlugin(REPO);
    await withApp(reset);
    console.log('✅ Notes and plugin are fresh');
  },
  async install([dir = REPO]) {
    copyPlugin(path.resolve(dir));
    await withApp(async (app) => {
      await reloadPlugin(app);
      console.log(`✅ Installed BudgetBase ${await app.page((b) => b.plugin().manifest.version)}`);
    });
  },
  async test(names) {
    if (!isRunning()) await COMMANDS.start([]);
    return withApp((app) => runChecks(app, names));
  },
  async cli(args) {
    console.log(await cli(...args));
  },
  async shot([file]) {
    if (!file) throw new Error('Give a file name for the picture');
    await withApp(async (app) => {
      const { data } = await app.send('Page.captureScreenshot', { format: 'png' });
      fs.writeFileSync(path.resolve(file), Buffer.from(data, 'base64'));
    });
    console.log(`✅ Saved ${path.resolve(file)}`);
  },
  async eval([script]) {
    if (!script) throw new Error('Give a script to run');
    const value = await withApp((app) => app.evaluate(`(async (b) => { ${script} })(window.budgetBench)`));
    console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
  }
};

const [command, ...args] = process.argv.slice(2);
if (!Object.hasOwn(COMMANDS, command ?? '')) {
  console.log(HELP);
  process.exit(command && command !== '--help' ? 1 : 0);
}
try {
  process.exit(await COMMANDS[command](args) === false ? 1 : 0);
} catch (error) {
  console.error(`❌ ${error.message}`);
  process.exit(1);
}
