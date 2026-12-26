#!/usr/bin/env node
/* Cross-platform build helper for TraveX (local, E2E, Render, CI).
   - Ensures backend production dependencies and frontend build tools (including Vite under NODE_ENV=production)
     are installed when missing, preventing Render `vite: not found` (exit status 127) failures.
   - Invokes Vite directly via Node.js (`frontend/node_modules/vite/bin/vite.js`) instead of relying on PATH.
   - In `--postinstall` mode, runs only when `RENDER=true` so local/CI root installs stay fast. */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REQUIRED_BACKEND_PACKAGES = ['express', 'dotenv', 'mongoose'];
const REQUIRED_FRONTEND_PACKAGES = ['react', 'vite', '@vitejs/plugin-react', '@tailwindcss/vite', 'tailwindcss'];

export function hasPackageInstalled(projectDir, pkgName) {
  const pkgDir = path.join(projectDir, 'node_modules', ...pkgName.split('/'));
  if (!fs.existsSync(path.join(pkgDir, 'package.json'))) return false;
  if (pkgName === 'vite' && !fs.existsSync(path.join(pkgDir, 'bin', 'vite.js'))) return false;
  return true;
}

export function needsBackendInstall(rootDir) {
  const backendDir = path.join(rootDir, 'backend');
  return REQUIRED_BACKEND_PACKAGES.some((pkg) => !hasPackageInstalled(backendDir, pkg));
}

export function needsFrontendInstall(rootDir) {
  const frontendDir = path.join(rootDir, 'frontend');
  return REQUIRED_FRONTEND_PACKAGES.some((pkg) => !hasPackageInstalled(frontendDir, pkg));
}

function runStep(command, args, { cwd, env = process.env, shell = false } = {}) {
  const res = spawnSync(command, args, { cwd, env, stdio: 'inherit', shell });
  if (res.error) throw res.error;
  if (typeof res.status === 'number' && res.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} exited with status ${res.status}`);
  }
}

function npmCommand() {
  return process.platform === 'win32' ? 'npm.cmd' : 'npm';
}

export function buildProject({ rootDir, postinstall = false, env = process.env } = {}) {
  const root = path.resolve(rootDir || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
  if (postinstall && env.RENDER !== 'true') {
    return { skipped: true, reason: 'postinstall skipped outside Render' };
  }

  const npm = npmCommand();
  const useShell = process.platform === 'win32';
  const installed = [];

  if (needsBackendInstall(root)) {
    console.log('[build] Installing backend production dependencies...');
    runStep(npm, ['install', '--prefix', 'backend', '--omit=dev', '--no-audit', '--no-fund'], {
      cwd: root,
      env,
      shell: useShell,
    });
    installed.push('backend');
  }

  if (needsFrontendInstall(root)) {
    console.log('[build] Installing frontend dependencies (including dev build tools)...');
    // Force devDependencies install even when Render sets NODE_ENV=production during builds.
    const installEnv = { ...env, npm_config_include: 'dev' };
    delete installEnv.NODE_ENV;
    runStep(npm, ['install', '--include=dev', '--prefix', 'frontend', '--no-audit', '--no-fund'], {
      cwd: root,
      env: installEnv,
      shell: useShell,
    });
    installed.push('frontend');
  }

  const frontendDir = path.join(root, 'frontend');
  const viteBin = path.join(frontendDir, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!fs.existsSync(viteBin)) {
    throw new Error(`Vite CLI missing at ${viteBin} after frontend dependency check.`);
  }

  runStep(process.execPath, [viteBin, 'build'], { cwd: frontendDir, env });
  return { skipped: false, installed };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const args = new Set(process.argv.slice(2));
  try {
    buildProject({ postinstall: args.has('--postinstall') });
  } catch (err) {
    console.error(`[build] Failed: ${err.message}`);
    process.exit(1);
  }
}
