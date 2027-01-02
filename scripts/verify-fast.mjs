import { spawn } from 'node:child_process';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

const repoRoot = path.resolve(import.meta.dirname, '..');
const skipUnit = process.argv.includes('--skip-unit');

const TASKS = [
  { name: 'check', cmd: 'pnpm', args: ['check'] },
  { name: 'typecheck', cmd: 'pnpm', args: ['typecheck'] },
  ...(skipUnit ? [] : [{ name: 'test:unit', cmd: 'pnpm', args: ['test:unit'] }]),
  { name: 'check:boundaries', cmd: 'node', args: ['scripts/check-boundaries.mjs'] },
  { name: 'check:comments', cmd: 'node', args: ['scripts/check-comments.mjs'] },
  { name: 'check:templates', cmd: 'node', args: ['scripts/check-vue-templates.mjs'] },
  { name: 'check:licenses', cmd: 'node', args: ['scripts/check-licenses.mjs'] },
];

const activeChildren = new Set();

function terminateChildren(signal) {
  for (const child of activeChildren) {
    child.kill(signal);
  }
}

process.once('SIGINT', () => {
  terminateChildren('SIGINT');
  process.exit(130);
});
process.once('SIGTERM', () => {
  terminateChildren('SIGTERM');
  process.exit(143);
});

function runTask(task) {
  return new Promise((resolve) => {
    const started = performance.now();
    const chunks = [];
    const child = spawn(task.cmd, task.args, {
      cwd: repoRoot,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    activeChildren.add(child);
    child.stdout.on('data', (chunk) => chunks.push(chunk));
    child.stderr.on('data', (chunk) => chunks.push(chunk));
    child.on('close', (code) => {
      activeChildren.delete(child);
      const durationMs = performance.now() - started;
      const output = Buffer.concat(chunks).toString('utf8');
      resolve({ name: task.name, code: code ?? 1, durationMs, output });
    });
    child.on('error', (error) => {
      activeChildren.delete(child);
      const durationMs = performance.now() - started;
      resolve({ name: task.name, code: 1, durationMs, output: String(error) });
    });
  });
}

const totalStarted = performance.now();
const results = await Promise.all(TASKS.map(runTask));
const totalSeconds = ((performance.now() - totalStarted) / 1000).toFixed(2);

let failed = false;
for (const res of results) {
  const status = res.code === 0 ? 'PASS' : 'FAIL';
  const secs = (res.durationMs / 1000).toFixed(2);
  console.log(`  [${status}] ${res.name.padEnd(18)} ${secs}s`);
  if (res.code !== 0) {
    failed = true;
    process.stderr.write(`\n--- ${res.name} output ---\n${res.output}\n`);
  }
}

console.log(`verify:fast ${failed ? 'FAILED' : 'PASSED'} in ${totalSeconds}s`);
if (failed) {
  process.exit(1);
}
