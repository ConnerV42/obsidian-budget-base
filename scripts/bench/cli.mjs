import { spawn } from 'node:child_process';

// The Obsidian CLI can hang after it has answered, and its exit code is always 0.
// So a call ends when it exits, when it goes quiet after an answer, or at the limit.
const QUIET_MS = 1500;

export function runCli(args, { command = 'obsidian', env = process.env, limitMs = 8000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = '';
    let quiet;
    const finish = () => {
      clearTimeout(quiet);
      clearTimeout(limit);
      child.kill('SIGKILL');
      resolve(text.trim());
    };
    const limit = setTimeout(finish, limitMs);
    const read = (chunk) => {
      text += chunk;
      clearTimeout(quiet);
      quiet = setTimeout(finish, QUIET_MS);
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.on('error', (error) => {
      clearTimeout(limit);
      reject(error);
    });
    child.on('close', finish);
  });
}
