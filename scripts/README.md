# TraveX Automation, Build & Keep-Alive Scripts

This folder holds cross-platform Node.js automation scripts that keep local setup effortless, cloud builds predictable, and free-tier Render deployments awake.

---

## Script Pipeline Overview

```mermaid
flowchart LR
    Boot["bootstrap-env.mjs<br/>Secrets + Demo Creds + Local Defaults"] --> Lint["ESLint<br/>backend + frontend"]
    Lint --> Test["node --test<br/>45 backend + 10 frontend suites"]
    Test --> Build["build.mjs<br/>Vite SPA Bundle"]
    Build --> E2E["Playwright E2E<br/>16 Browser Specs"]
    Build --> Deploy["Render + Vercel Deploy"]
    Deploy --> Keep["keepalive.mjs + GitHub Cron<br/>Probes /health every 10m"]
```

---

## Root & Script Commands

| Script / File | Command | What It Does |
| --- | --- | --- |
| [`bootstrap-env.mjs`](bootstrap-env.mjs) | `npm run bootstrap` | Idempotently creates `backend/.env` (with 64-char hex `JWT_SECRET`, `EMAIL_WEBHOOK_SECRET`, `APP_ENCRYPTION_KEY`, `CSRF_SECRET`, plus strong random passwords for `organizer@travex.demo` and `user@travex.demo`), writes public-only `frontend/.env`, strips legacy Nodemailer/Twilio vars, and saves local demo credentials to gitignored `backend/.local/demo-credentials.txt`. |
| [`build.mjs`](build.mjs) | `npm run build` | Checks for missing backend/frontend dependencies (forcing `devDependencies` install so `vite` is always present even when `NODE_ENV=production` on Render) and invokes Vite directly via Node.js. Supports `--postinstall` (`RENDER=true` only). |
| [`keepalive.mjs`](keepalive.mjs) | `npm run keepalive` | Probes `GET /health` with bounded retries (`5s`, `10s`) and timeout protection (`20s` default) to prevent Render free-tier 15-minute inactivity spin-down. Used by [`.github/workflows/backend-keepalive.yml`](../.github/workflows/backend-keepalive.yml) every 10 minutes. Supports `--once` and `--watch`. |
| [`run-all.mjs`](run-all.mjs) | `npm run run:all` / `npm run run:all:fast` | Full verification runner: executes `bootstrap` -> `lint` -> `test` -> `build` -> `test:e2e` (skip E2E with `--skip-e2e`). |
| [`../run.bat`](../run.bat) | Double-click or `run.bat` | Windows one-click launcher: validates Node.js, bootstraps `.env`, starts backend (`5050`) and Vite frontend (`5173`), tracks PIDs in `logs/travex-pids.json`, waits for health readiness, and opens the browser. |
| [`../stop.bat`](../stop.bat) | Double-click or `stop.bat` | Safely stops the tracked TraveX frontend/backend process trees recorded in `logs/travex-pids.json` without touching unrelated Node processes. |

---

## Useful Flags

```bash
# Run bootstrap with rotated demo passwords and an admin bootstrap account
node scripts/bootstrap-env.mjs --rotate-demo --ensure-admin

# Run full lint, backend+frontend tests, and production build without Playwright E2E
npm run run:all:fast

# Probe a custom backend health endpoint once
KEEPALIVE_URL=https://your-service.onrender.com/health node scripts/keepalive.mjs --once
```
