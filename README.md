<div align="center">

# TraveX — Centralized Platform for Trip Discovery and Sharing

**India is better explored together.**  
*Compare independent group-trip organizers side by side, plan custom multi-day India routes, converse with **Travion AI** in 6 Indian languages, reserve seats atomically, and share live safety briefings with trusted contacts.*

[![Node.js](https://img.shields.io/badge/Node.js-24%E2%80%9326-339933?style=flat-square&logo=node.js&logoColor=white)](package.json)
[![React](https://img.shields.io/badge/React-19.3-61DAFB?style=flat-square&logo=react&logoColor=black)](frontend/package.json)
[![MongoDB](https://img.shields.io/badge/MongoDB-Mongoose%209-47A248?style=flat-square&logo=mongodb&logoColor=white)](backend/package.json)
[![Vite](https://img.shields.io/badge/Vite-8.3-646CFF?style=flat-square&logo=vite&logoColor=white)](frontend/vite.config.js)
[![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue.svg?style=flat-square)](LICENSE)
[![Live App](https://img.shields.io/badge/Live%20Deploy-minor--travex.onrender.com-146C94?style=flat-square&logo=render&logoColor=white)](https://minor-travex.onrender.com)

[About & Bio](#-about-travex-project-bio--maintainer) · [Quick Start](#-quick-start-zero-api-keys-needed) · [3D System Overview](#-3d-isometric-architecture-overview) · [Architecture Diagrams](#-architecture--data-flow-diagrams) · [Features](#-what-travex-does-for-real-people) · [Deployment](#-cloud-deployment--cold-start-resilience) · [Module Guides](#-detailed-module-documentation)

</div>

---

## Why TraveX Exists

Group travel in India today is fragmented across Instagram reels, WhatsApp forwards, and DMs that all start with *"DM for price and itinerary."* Travellers struggle to compare two Manali or Spiti departures fairly, family members have no verified summary of who their loved ones are travelling with, and small independent organizers end up answering the same pickup and exclusion questions fifty times a day.

**TraveX** (built for **CS508 Minor Project I · Group 5**) brings everyone onto one transparent, honest platform:

- **For Travellers:** Browse fixed-departure trips from independent regional organizers, compare itineraries and exclusions side by side, plan custom point-to-point India road/rail/flight routes with real budget math, talk to **Travion** in 6 Indian languages, book seats with atomic availability holds, and send verified safety briefings to family.
- **For Trip Organizers:** Paste an existing social-media caption into **AI Package Studio** to turn unstructured text into a structured listing—without invented prices or dates—manage departure capacities, confirm bookings, export CSV manifests, and message confirmed travellers in private departure boards.
- **For Platform Admins:** Verify organizer identity/business documents before granting publishing access, moderate listings and group chat reports, inspect optimization telemetry, and audit every sensitive action.

---

## 🧊 3D Isometric Architecture Overview

Every layer of TraveX is stacked from the **Browser Experience** at the top down to **Persistence, Caching & External Gateways** at the base—designed to run **locally with zero paid API keys** while scaling smoothly to **Vercel + Render + MongoDB Atlas** in production.

```text
      ╔═════════════════════════════════════════════════════════════════════════════╗
     ╱  LAYER 5 · PRESENTATION & EDGE (React 19 · Vite 8 · Tailwind v4 · Vercel)   ╱│
    ╠═════════════════════════════════════════════════════════════════════════════╣ │
    ║  • Traveller Discovery, Compare Tray, Trip Planner & Interactive Leaflet Map║ │
    ║  • Travion Voice & Text Consultant (6 Languages · Web Speech / Cloud TTS)   ║ │
    ║  • Operator Studio & Admin Verification Console + ServerWakeupBanner Gate   ║ │
    ╚═════════════════════════════════════════════════════════════════════════════╝ │
          │                             ▲                             │             │
          │ HTTPS / REST + CSRF Cookie  │ Socket.IO / SSE             │ /uploads    │
          ▼                             │                             ▼             │
      ╔═════════════════════════════════════════════════════════════════════════════╗
     ╱  LAYER 4 · API GATEWAY & SECURITY (Express · Render / Vercel Serverless)    ╱│
    ╠═════════════════════════════════════════════════════════════════════════════╣ │
    ║  requestLog ─► Helmet CSP ─► CORS Allowlist ─► Gzip ─► i18n Locale          ║ │
    ║  ─► DB Readiness 503 Gate ─► HMAC Double-Submit CSRF ─► JWT + RBAC Guard    ║ │
    ╚═════════════════════════════════════════════════════════════════════════════╝ │
          │                             │                             │             │
          ▼                             ▼                             ▼             │
      ╔═════════════════════════════════════════════════════════════════════════════╗
     ╱  LAYER 3 · DOMAIN & INTELLIGENCE ENGINES (27 Route Modules)                 ╱│
    ╠═════════════════════════════════════════════════════════════════════════════╣ │
    ║  [Discovery & Stravl]   [Route & Budget Planner]   [Trip & Filter Optimizer]║ │
    ║  [AI Studio Grounding]  [Booking & Seat Engine]    [Brevo Comms & Razorpay] ║ │
    ╚═════════════════════════════════════════════════════════════════════════════╝ │
          │                             │                             │             │
          ▼                             ▼                             ▼             │
      ╔═════════════════════════════════════════════════════════════════════════════╗
     ╱  LAYER 2 · SPEED, CACHE & REALTIME FABRIC                                   ╱│
    ╠═════════════════════════════════════════════════════════════════════════════╣ │
    ║  L1 In-Process LRU + SWR  <──►  L2 Redis / Valkey  <──►  InvalidationHub    ║ │
    ║  Socket.IO Room Gateway   <──►  Server-Sent Events (SSE) Serverless Fallback║ │
    ╚═════════════════════════════════════════════════════════════════════════════╝ │
          │                             │                             │             │
          ▼                             ▼                             ▼             │
      ╔═════════════════════════════════════════════════════════════════════════════╗
     ╱  LAYER 1 · DATA, MEDIA & EXTERNAL PROVIDERS                                 ╱│
    ╠═════════════════════════════════════════════════════════════════════════════╣ │
    ║  MongoDB Atlas (40 Models · ACID Tx) │ Embedded WiredTiger (Local Dev)      ║ │
    ║  Storage: GridFS / Disk / Cloudflare R2 │ Datasets: GeoNames · Stravl · MoT ║ │
    ║  External: OSM/OSRM · Open-Meteo · Brevo v3 · Razorpay · Gemini/Anthropic   ║ │
    ╚═════════════════════════════════════════════════════════════════════════════╝ ┘
```

---

## 🗺️ Architecture & Data Flow Diagrams

### 1. Full-Stack System & Cold-Start Keep-Alive Topology

```mermaid
flowchart TB
    User(["Traveller / Organizer / Admin Browser"])
    GHA["GitHub Actions Cron<br/>(Every 10m via scripts/keepalive.mjs)"]

    subgraph Edge["Frontend Hosting (Vercel CDN)"]
        SPA["React 19 SPA (frontend/dist)<br/>ServerWakeupBanner + Axios Retry Gate"]
    end

    subgraph API["Backend Host (Render Node 26 / api/index.js)"]
        Health["/health (DB-free Liveness)<br/>/api/health & /api/health/ready"]
        Core["Express API (27 Route Groups)<br/>CSRF · JWT · Rate Limiter · Compression"]
        RT["Realtime Hub<br/>Socket.IO + SSE Fallback"]
        Engines["AI Studio · Travion NLU · Planner<br/>Stravl Recommender · Optimizers"]
    end

    subgraph Data["Storage & Caching"]
        Mongo[("MongoDB Atlas / Local Embedded<br/>40 Mongoose Models + GridFS")]
        Redis[("Redis / Valkey L2 Cache<br/>(Optional; L1 LRU Fallback)")]
        R2[("Cloudflare R2 / Disk<br/>(Optional Object Storage)")]
    end

    subgraph External["External APIs (Graceful Zero-Key Fallbacks)"]
        OSM["OSM / Nominatim / Photon / OSRM<br/>Overpass / Wikidata / Open-Meteo"]
        Brevo["Brevo v3 REST API<br/>Transactional Email, SMS & Webhooks"]
        Rzp["Razorpay Standard Checkout<br/>Orders, Signature Verify & Webhooks"]
        AIProv["Gemini / OpenAI / Anthropic<br/>(Optional; Local NLP Default)"]
    end

    User --> SPA
    SPA -- "HTTPS (/api/*, /uploads/*)" --> Core
    SPA -. "WS / SSE (/socket.io, /events)" .-> RT
    GHA -- "GET /health (20s timeout, 3x retry)" --> Health

    Core --> Engines
    Core --> Mongo
    Core --> Redis
    Core --> R2
    Engines --> OSM
    Engines --> AIProv
    Core --> Brevo
    Core --> Rzp
```

---

### 2. The Three User Journeys

```mermaid
flowchart LR
    subgraph T["1 · Traveller Journey"]
        T1["Discover Trips<br/>Structured / AI NL / Stravl"] --> T2["Compare Side-by-Side<br/>& Plan Custom Route"]
        T2 --> T3["Request Seats<br/>(Atomic Hold · 48h TTL)"]
        T3 --> T4["Organizer Confirms<br/>Razorpay or Offline Pay"]
        T4 --> T5["Live Departure Group<br/>+ Share Safety Briefing"]
        T5 --> T6["Post-Trip Review"]
    end

    subgraph O["2 · Trip Organizer Journey"]
        O1["Submit KYC Request<br/>+ Proof Documents"] --> O2["Receive Admin<br/>Approval Token"]
        O2 --> O3["AI Package Studio<br/>Paste Social Caption"]
        O3 --> O4["Publish Package &<br/>Schedule Departures"]
        O4 --> O5["Confirm Bookings,<br/>CSV Manifest & Refunds"]
    end

    subgraph A["3 · Admin & Trust Journey"]
        A1["Review Organizer<br/>Verification Queue"] --> A2["Approve / Reject<br/>Organizers & Packages"]
        A2 --> A3["Moderate Group Chat<br/>& Listing Reports"]
        A3 --> A4["Audit Logs, Hygiene<br/>& Error Telemetry"]
    end
```

---

### 3. Booking, Atomic Seat Hold & Payment Lifecycle

```mermaid
sequenceDiagram
    actor Tr as Traveller
    participant FE as React SPA
    participant API as Express /api/bookings
    participant DB as MongoDB (ACID Tx)
    actor Org as Organizer
    participant Rzp as Razorpay

    Tr->>FE: Select departure & enter traveller ages/contact
    FE->>API: POST /api/bookings (CSRF + Idempotency Key)
    API->>DB: Atomically decrement seatsAvailable (if open & seats fit)
    alt Departure full or closed
        DB-->>API: Insufficient seats
        API-->>FE: 409 Conflict + Real Alternative Departures
    else Seats held
        DB-->>API: Booking (status: requested, 48h hold)
        API-->>FE: 201 Created + Confirmation Notification
    end

    Org->>API: POST /api/operator/bookings/:id/confirm
    API->>DB: Transition requested -> confirmed + join TripGroup
    API-->>Tr: Realtime notification + Group Chat unlocked

    opt Online Checkout Enabled
        Tr->>API: POST /api/bookings/:id/razorpay/order
        API->>Rzp: Create order (server-computed remaining INR)
        Tr->>Rzp: Complete UPI / Card / Netbanking Checkout
        Rzp-->>FE: payment_id, order_id, signature
        FE->>API: POST /api/bookings/:id/razorpay/verify
        API->>DB: Verify HMAC-SHA256 & credit PaymentRecord + amountPaid
    end
```

---

### 4. AI Grounding & Deterministic Safety Pipeline

TraveX never lets an LLM invent trip facts:

```mermaid
flowchart LR
    Raw["Social Post / Voice / Search Prompt"] --> Mode{"External AI Key<br/>Configured?"}
    Mode -- "Yes (Gemini / OpenAI / Anthropic)" --> LLM["Structured JSON Schema Call"]
    Mode -- "No (AI_PROVIDER=local)" --> NLP["Built-in Deterministic Local NLP"]
    LLM --> Ground["Grounding & Validation Gate<br/>• numberInText(): verifies prices, seats, days<br/>• dateInText(): verifies future day/month pairs<br/>• Drops ungrounded guesses & flags warnings"]
    NLP --> Ground
    Ground --> Out["Honest Draft / Search Results + Missing-Field Checklist"]
```

---

## ✨ What TraveX Does for Real People

| Area | Capabilities |
| --- | --- |
| **Trip Discovery & Compare** | Filter published departures by pickup city, destination, date window, budget, duration, and preferences; compare multiple packages row-by-row on inclusions, exclusions, stay, transport, and cancellation policy; inspect `6` Indian landscapes, `10` featured cities, `30` curated places, and `152` pan-India curated itineraries across `8` regional operators. |
| **Dynamic Route & Budget Planner** | Plan custom India routes (`From -> Waypoints -> To`) on an interactive Leaflet map with OSRM road routing, multi-mode comparison (`Flight`, `Train`, `Bus`, `Cab`, `Self-Drive`), day-by-day itinerary generation, weekend/holiday/seasonal pricing (`datePricing`), `tripOptimizer` savings suggestions, weather forecasts (Open-Meteo), currency conversion (Frankfurter ECB), and shareable saved itineraries. |
| **Personal Suggestions (Stravl)** | Calibrated against `80,301` traveler preference signals from `Stravl-Data` combined with verified GeoNames coordinates (`1,500` Indian locations) and official Ministry of Tourism 2026 state/UT context—with synthetic datasets quarantined separately. |
| **Travion AI Voice & Text Consultant** | Multilingual floating travel companion across **6 Indian languages** (`English`, `हिन्दी`, `मराठी`, `తెలుగు`, `മലയാളം`, `ગુજરાતી`). Supports speech-to-text, neural/browser voice playback (`Zephyr`, `Aoede`, `Kore`, `Puck`), live action cards, itinerary saves, and in-app navigation. |
| **AI Package Studio** | Organizers paste raw WhatsApp/Instagram posts and immediately get a structured package draft with deterministic missing-field checklists (`hotel category`, `pickup time`, `exclusions`, `cancellation policy`) and strict grounding so hallucinated numbers/dates are automatically stripped. |
| **Booking, Escrow & Refunds** | One active request per departure per traveller, `48h` automatic expiry sweep for unconfirmed holds, verified Razorpay Standard Checkout + raw-body HMAC webhook reconciliation, refund initiation/acknowledgement, and CSV passenger manifests. |
| **Trusted Contacts & Safety Sharing** | Add trusted emergency contacts, preview exact safety briefings (pickup point, organizer phone, accommodation, day-wise itinerary), and send tracked alerts via Brevo Email/SMS with monotonic delivery status webhooks (`SENT` -> `DELIVERED` / `FAILED`). |
| **Realtime Departure Groups** | Private chat boards per departure with Socket.IO rooms (and automatic SSE/polling fallback), typing indicators, pinned organizer announcements, mute/leave controls, and moderator reporting. |
| **Hardened Auth & Security** | Email & Phone 6-digit OTP (`3m` TTL, `5` attempts, `60s` resend cooldown), Google Identity Services login, mandatory admin KYC verification for new organizers, HMAC-signed double-submit CSRF cookies, JWT `tokenVersion` instant revocation (`logout-all`), Sharp WebP image sanitization, and PII-scrubbed observability. |

---

## 📁 Project Structure

```text
travex/
├── api/
│   └── index.js                  # Vercel serverless entrypoint delegating to backend/src/serverless.js
├── backend/
│   ├── src/
│   │   ├── config/               # DB topology/embedded fallback, env validation, origins, OTP, secrets
│   │   ├── content/              # Editorial India landscapes, cities & places (content-as-code)
│   │   ├── datasets/             # Processed GeoNames, Stravl, MoT 2026, 152 curated trips & importers
│   │   ├── locales/              # 6-language server messages, email/SMS & HTTP error localization
│   │   ├── middleware/           # Auth/RBAC, HMAC CSRF, gzip compression, rate limiting, logging
│   │   ├── migrations/           # Idempotent v0.1 foundation content & package linker
│   │   ├── models/               # 40 Mongoose schemas (Users, Trips, Bookings, Groups, Datasets...)
│   │   ├── realtime/             # Socket.IO + optional Redis adapter + SSE serverless streams
│   │   ├── routes/               # 27 Express route modules (+ operator/ sub-router)
│   │   └── services/             # AI, Discovery, Planner, Optimizer, Brevo, Razorpay, Cache, Storage
│   ├── test/                     # 45 Node unit & integration test suites
│   └── README.md                 # Backend architecture & API reference
├── frontend/
│   ├── src/
│   │   ├── components/           # Maps, Wakeup Banner, Travion Voice Widget, Security & OTP cards
│   │   ├── design/               # Design system Navbar, Cards, SearchBox, CompareTray, Dialogs
│   │   ├── i18n/ & locales/      # 6 languages x 9 JSON namespaces (lazy-loaded)
│   │   ├── lib/                  # Axios CSRF/retry client, ServerWakeup controller, Auth, Socket, Voice
│   │   ├── motion/ & scenes/     # Custom SVG Indian city/landscape artwork + GSAP reduced-motion hooks
│   │   ├── pages/                # Booking, Groups, Account, Operator Dashboard & Admin Console
│   │   └── traveller/            # Home, Trips, Explore India, Cities, Places, Planner, Decide, Compare
│   ├── test/                     # 10 frontend unit test suites (47 test cases)
│   └── README.md                 # Frontend SPA & localization guide
├── e2e/                          # 16 Playwright browser specs + isolated WiredTiger harness + AI/Brevo stub
├── scripts/                      # bootstrap-env.mjs, build.mjs, keepalive.mjs, run-all.mjs
├── .github/workflows/            # backend-keepalive.yml (10m cron preventing Render free-tier sleep)
├── render.yaml                   # Render production blueprint
├── vercel.json                   # Vercel full-stack + frontend deployment config
├── run.bat / stop.bat            # Windows one-click dev launcher & safe process-tree stopper
└── package.json                  # Workspace scripts
```

---

## 🚀 Quick Start (Zero API Keys Needed)

TraveX is engineered to run out of the box on your laptop with **no external database server, no OpenAI key, and no paid map key required** (uses embedded MongoDB WiredTiger in `backend/.data/`, built-in local NLP parser, and Leaflet + OpenStreetMap).

### Prerequisites
- **Node.js** `>= 24 < 27` (tested on Node `26.x`) and **npm**

### Option A · Cross-Platform Terminal Setup

```bash
# 1. Install root, backend, and frontend dependencies
npm run setup

# 2. Auto-generate local secrets, .env files, and random demo account passwords
npm run bootstrap

# 3. Start backend API (:5050) and Vite frontend (:5173) concurrently
npm run dev
```

Open **[http://localhost:5173](http://localhost:5173)** in your browser.

### Option B · Windows One-Click Launcher

Double-click [`run.bat`](run.bat) (or run `.\run.bat` from PowerShell) to automatically check Node.js, run bootstrap, start both backend & frontend in the background, wait for `/api/health`, and open the browser. Run [`stop.bat`](stop.bat) when finished to cleanly stop only the tracked TraveX processes.

---

## 🧪 Demo Accounts & Seeding

When running locally in development, the database automatically seeds sample group trips, India directory content, and curated pan-India trips on an empty database (`SEED_ON_EMPTY` / embedded mode).

To wipe and reseed the local database manually:

```bash
npm run seed
```

Strictly **two** local demo user accounts are provisioned (no hardcoded credentials are ever committed to Git):

| Role | Email | Where Password Is Stored Locally |
| --- | --- | --- |
| **Organizer (Operator)** | `organizer@travex.demo` | `backend/.local/demo-credentials.txt` (gitignored, auto-generated by `npm run bootstrap`) |
| **Traveller (Registered User)** | `user@travex.demo` | `backend/.local/demo-credentials.txt` (gitignored, auto-generated by `npm run bootstrap`) |

> **Need an Admin account locally?** Run `node scripts/bootstrap-env.mjs --ensure-admin` followed by `npm run bootstrap-admin --prefix backend` (or configure `ADMIN_BOOTSTRAP_EMAIL` and `ADMIN_BOOTSTRAP_PASSWORD` in `backend/.env`). In production (`NODE_ENV=production`), demo accounts are disabled by default (`DEMO_ACCOUNTS_ENABLED=false`).

---

## ⚙️ Environment & Optional Integrations

Sentinel values like `NOT_REQUIRED` or `local` cleanly keep optional providers disabled without crashing startup. See [`.env.example`](.env.example), [`backend/.env.example`](backend/.env.example), and [`frontend/.env.example`](frontend/.env.example).

| Integration | Local Zero-Key Default | Production / Optional Enhancement |
| --- | --- | --- |
| **Database** | Embedded MongoDB (`backend/.data`) | Set `MONGODB_URI` (MongoDB Atlas replica set for ACID transactions) |
| **AI / NLP** | `AI_PROVIDER=local` (`travex-local-nlp`) | Set `AI_PROVIDER=openai` (Gemini OpenAI-compatible) or `anthropic` + `AI_API_KEY` |
| **Maps & Routing** | Leaflet + OpenStreetMap + OSRM + Photon + Overpass | Optionally add `GOOGLE_MAPS_API_KEY`, `MAPBOX_ACCESS_TOKEN`, `GRAPHHOPPER_API_KEY`, `OPENTRIPMAP_API_KEY` |
| **Email & SMS OTP** | Disabled gracefully when unconfigured | Set `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_WEBHOOK_SECRET` (+ `BREVO_SMS_ENABLED=true`) |
| **Online Payments** | Offline organizer payment trail | Set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` |
| **File Storage** | `gridfs` (or `disk` in `uploads/`) | `gridfs` (recommended on Render/Vercel) or Cloudflare R2 (`UPLOAD_STORAGE=r2`) |
| **Cache & Realtime** | In-process L1 LRU + Socket.IO memory adapter | Set `REDIS_URL` / `VALKEY_URL` for L2 distributed cache & multi-node Socket.IO adapter |
| **Google Sign-In** | Disabled unless Client ID is set | Set `GOOGLE_CLIENT_ID` (Web Client ID with Authorized JS Origins) |
| **Observability** | Structured request logs + in-app error metrics | Set `SENTRY_DSN` and `OTEL_ENABLED=true` (PII & travel fields automatically scrubbed) |

---

## ✅ Testing, Linting & Quality Verification

```bash
# ESLint checks across backend & frontend
npm run lint

# All 45 backend integration/unit test files + 10 frontend test files (47 cases)
npm test

# Production Vite build (outputs to frontend/dist)
npm run build

# End-to-end Playwright Chromium suite (16 specs incl. axe-core accessibility & responsive checks)
npm run test:e2e

# Single-command pipelines (bootstrap -> lint -> test -> build [-> test:e2e])
npm run run:all:fast   # Skips E2E for fast local/CI checks
npm run run:all        # Runs the full end-to-end pipeline
```

---

## ☁️ Cloud Deployment & Cold-Start Resilience

TraveX supports **single-origin Render**, **full-stack Vercel**, or **split-origin (Vercel Frontend + Render Backend)** deployments:

- **Render Blueprint ([`render.yaml`](render.yaml)):** Builds both workspaces (`scripts/build.mjs` ensures `vite` is installed even under `NODE_ENV=production`), starts `backend/src/server.js`, and exposes `/api/health` for Render health checks and `/health` for lightweight liveness pings.
- **Vercel ([`vercel.json`](vercel.json) & [`frontend/vercel.json`](frontend/vercel.json)):** Serves static assets from `frontend/dist` with immutable caching for `/assets/*` and rewrites `/api/*` & `/uploads/*` to either the Vercel serverless adapter ([`api/index.js`](api/index.js)) or the Render backend (`https://minor-travex.onrender.com`).
- **Keep-Alive & Frontend Wake Gate:**
  - [`.github/workflows/backend-keepalive.yml`](.github/workflows/backend-keepalive.yml) runs `node scripts/keepalive.mjs --once` every 10 minutes (`4,14,24,34,44,54 * * * *`) to prevent Render free-tier spin-down.
  - On the client, [`ServerWakeupBanner.jsx`](frontend/src/components/ServerWakeupBanner.jsx) deduplicates `/api/health` retries with exponential backoff so first-load visitors see calm, transparent wake progress instead of broken error screens.

---

## 📚 Detailed Module Documentation

| Guide | What You Will Find Inside |
| --- | --- |
| [**Backend Architecture & API Guide**](backend/README.md) | Middleware flow diagram, all 27 route modules, 40 Mongoose models, caching/storage adapters, and backend CLI commands |
| [**Frontend SPA & Localization Guide**](frontend/README.md) | React 19 + Vite 8 layout diagram, 6-language i18n loader, Travion voice widget, Leaflet maps, and routes |
| [**Datasets & Verification Policy Guide**](backend/src/datasets/README.md) | Data provenance flowchart, GeoNames/Stravl/MoT/152-trip catalog details, and synthetic quarantine rules |
| [**Playwright E2E Harness Guide**](e2e/README.md) | Isolated WiredTiger DB + AI/Brevo stub architecture and breakdown of all 16 E2E specs |
| [**Automation & Keep-Alive Scripts Guide**](scripts/README.md) | Bootstrapper, cross-platform build helper, keep-alive probe, `run-all.mjs`, and Windows `.bat` launchers |

---

## 👤 About TraveX, Project Bio & Maintainer

### Project Profile
- **Project Name:** **TraveX — Centralized Platform for Trip Discovery and Sharing**
- **Academic Cohort:** **CS508 Minor Project I · Group 5 (Jul–Dec 2026)**
- **Live Production URL:** [minor-travex.onrender.com](https://minor-travex.onrender.com) (`/api/health` monitored every 10 minutes via GitHub Actions)
- **Repository:** [github.com/aditya-vijayvargiya-web/minor-travex](https://github.com/aditya-vijayvargiya-web/minor-travex)
- **Short Summary:** Full-stack platform unifying fixed-departure comparison across independent Indian travel organizers, multilingual **Travion AI** route & budget planning (6 languages), atomic departure inventory reservations (Razorpay + offline settlement), admin KYC organizer verification, and automatic trusted-contact safety briefings.

### Maintainer / Author Bio
| Field | Details |
| --- | --- |
| **Developer & Architect** | **Aditya Vijayvargiya** ([`@aditya-vijayvargiya-web`](https://github.com/aditya-vijayvargiya-web)) |
| **Contact Email** | [`adityavijayvargiya2012@gmail.com`](mailto:adityavijayvargiya2012@gmail.com) |
| **Project Role** | System architecture, full-stack Node/Express + React 19 implementation, AI grounding & NLU planner, L1/L2 caching fabric, Brevo communications, and Playwright E2E suite |
| **Tech Focus** | Node.js `24–26` · Express · MongoDB / Mongoose 9 · React 19 · Vite 8 · Tailwind CSS v4 · Leaflet · Socket.IO · Playwright |

### GitHub Repository **About** Sidebar Reference
Use these exact values for the GitHub repository **About** panel (⚙️ Settings icon beside **About** on GitHub):
- **Description (concise):** `Centralized trip discovery, multi-operator comparison, 6-language Travion AI route planning & verified safety sharing across India.`
- **Website:** `https://minor-travex.onrender.com`
- **Topics:** `travex`, `trip-discovery`, `group-travel`, `india-travel`, `itinerary-planner`, `travion-ai`, `mern-stack`, `react`, `mongodb`, `express`, `leaflet`, `i18n`, `playwright`, `minor-project`

---

## 🔐 Security & Licensing

- **Secret Hygiene:** Protected by [`.gitleaks.toml`](.gitleaks.toml) and `.gitignore`; internal keys are cryptographically generated per machine via `scripts/bootstrap-env.mjs`.
- **Web Security:** Strict CORS origin allowlist, Helmet CSP headers, HMAC-signed double-submit CSRF tokens (`travex_csrf` + `X-CSRF-Token`), `bcryptjs` password hashing, `tokenVersion` global session revocation, SSRF protection on Wikimedia thumbnail relays, and spreadsheet formula neutralization on CSV exports.
- **License:** Distributed under the **GNU Affero General Public License v3.0 (`AGPL-3.0-only`)**. See [`LICENSE`](LICENSE).
