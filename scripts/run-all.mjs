#!/usr/bin/env node
/* Full-project verification runner for TraveX (`npm run run:all` / `npm run run:all:fast`).
   Runs environment bootstrap, ESLint, backend + frontend tests, production Vite build,
   and optional Playwright E2E suite in sequence with timing summaries. */

import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { bootstrapEnvironment } from './bootstrap-env.mjs';

export function parseRunAllArgs(argv = []) {
  const args = new Set(argv);
  return {
    help: args.has('--help') || args.has('-h'),
    skipBootstrap: args.has('--skip-bootstrap'),
    skipLint: args.has('--skip-lint'),
    skipTest: args.has('--skip-test'),
    skipBuild: args.has('--skip-build'),
    skipE2e: args.has('--skip-e2e'),
    quiet: args.has('--quiet'),
  };
}

function npmCommand() {
  return process.platform === 'win32' ? 'npm.cmd' : 'npm';
}

function runNpmScript(scriptName, { cwd, env = process.env } = {}) {
  const safeName = String(scriptName || '').trim();
  if (!/^[a-z0-9:_-]+$/i.test(safeName)) {
    throw new Error(`Invalid npm script name: ${safeName}`);
  }
  const res = process.platform === 'win32'
    ? spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `npm.cmd run ${safeName}`], {
      cwd,
      env,
      stdio: 'inherit',
      shell: false,
    })
    : spawnSync(npmCommand(), ['run', safeName], {
      cwd,
      env,
      stdio: 'inherit',
      shell: false,
    });
  if (res.error) throw res.error;
  if (typeof res.status === 'number' && res.status !== 0) {
    throw new Error(`npm run ${safeName} exited with status ${res.status}`);
  }
}

export async function runAll(options = {}) {
  const rootDir = path.resolve(
    options.rootDir || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'),
  );
  const env = options.env || process.env;
  const quiet = Boolean(options.quiet);
  const runScript = options.runScript || ((name) => runNpmScript(name, { cwd: rootDir, env }));
  const runBootstrap = options.runBootstrap || (() => bootstrapEnvironment({ rootDir, quiet }));

  const plan = [
    { name: 'bootstrap', enabled: !options.skipBootstrap, run: () => runBootstrap() },
    { name: 'lint', enabled: !options.skipLint, run: () => runScript('lint') },
    { name: 'test', enabled: !options.skipTest, run: () => runScript('test') },
    { name: 'build', enabled: !options.skipBuild, run: () => runScript('build') },
    { name: 'test:e2e', enabled: !options.skipE2e, run: () => runScript('test:e2e') },
  ];

  const results = [];
  for (const step of plan) {
    if (!step.enabled) {
      results.push({ name: step.name, status: 'skipped', durationMs: 0 });
      continue;
    }
    const started = Date.now();
    if (!quiet) console.log(`\n[run:all] Starting ${step.name}...`);
    // eslint-disable-next-line no-await-in-loop -- sequential verification pipeline
    await step.run();
    const durationMs = Date.now() - started;
    results.push({ name: step.name, status: 'passed', durationMs });
    if (!quiet) console.log(`[run:all] Completed ${step.name} in ${(durationMs / 1000).toFixed(2)}s`);
  }

  return results;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const opts = parseRunAllArgs(process.argv.slice(2));
  if (opts.help) {
    console.log([
      'Usage: node scripts/run-all.mjs [options]',
      '',
      'Options:',
      '  --skip-bootstrap   Skip idempotent .env and secret bootstrap',
      '  --skip-lint        Skip backend & frontend ESLint checks',
      '  --skip-test        Skip backend & frontend unit/integration tests',
      '  --skip-build       Skip frontend Vite production build',
      '  --skip-e2e         Skip Playwright end-to-end suite',
      '  --quiet            Reduce status output',
    ].join('\n'));
    process.exit(0);
  }
  runAll(opts).catch((err) => {
    console.error(`[run:all] Failed: ${err.message}`);
    process.exit(1);
  });
}
