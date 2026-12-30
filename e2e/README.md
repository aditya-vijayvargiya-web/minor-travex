# TraveX End-to-End (E2E) Test Suite

Playwright drives a real Chromium browser against a **production build** of the React SPA served by Express, backed by an isolated `MongoMemoryServer` (WiredTiger) instance and a local stub server for AI & Brevo APIs.

---

## How the E2E Harness Boots

```mermaid
sequenceDiagram
    participant PW as Playwright Runner
    participant AI as e2e/ai-stub.js (:5199)
    participant App as e2e/start-app.js (:5198)
    participant DB as MongoMemoryServer (:5197)

    PW->>AI: Start OpenAI + Brevo v3 HTTP stub
    PW->>App: npm run build && node e2e/start-app.js
    App->>DB: Boot isolated temp WiredTiger DB
    App->>App: Start Express (NODE_ENV=production, SEED_ON_EMPTY=true, AUTO_MIGRATE=true)
    PW->>App: Poll GET /api/health until ready
    PW->>PW: Run 16 specs serially (workers: 1) in Desktop Chrome
```

---

## Test Specification Map

| Spec File | Focus Area |
| --- | --- |
| [`01-traveller.spec.js`](01-traveller.spec.js) | Traveller registration/login, trip search & filters, compare tray, trip detail, booking request & seat release on cancel |
| [`02-organiser.spec.js`](02-organiser.spec.js) | Organizer dashboard, package creation, departure scheduling, booking confirm/reject, offline payments, announcements & trip group |
| [`03-quality.spec.js`](03-quality.spec.js) | Responsive layout (`360px` to `1440px`), zero horizontal overflow, console error checks, reduced-motion accessibility, CLS & long tasks |
| [`04-security.spec.js`](04-security.spec.js) | RBAC route guards, CSRF enforcement, XSS/injection sanitization, ownership boundaries |
| [`05-accessibility.spec.js`](05-accessibility.spec.js) | Automated WCAG accessibility scans via `@axe-core/playwright` across public and dashboard pages |
| [`05-reviews.spec.js`](05-reviews.spec.js) | Post-completion verified traveller reviews & rating updates |
| [`06-travex-workflows.spec.js`](06-travex-workflows.spec.js) | Trusted contacts, previewable safety briefings, trip sharing, notifications, and end-to-end TraveX workflows |
| [`07-dynamic-planner.spec.js`](07-dynamic-planner.spec.js) | Custom route planning (`/plan`), waypoints, day-wise itinerary editing, dynamic add-ons, budget calculation |
| [`08-multilingual.spec.js`](08-multilingual.spec.js) | Instant switching across all 6 languages (`en`, `hi`, `mr`, `te`, `ml`, `gu`), `html[lang]`, reload persistence & mobile overflow |
| [`09-voice-assistant.spec.js`](09-voice-assistant.spec.js) | Travion AI voice/chat widget, starter prompts, live transcripts, minimize/auto-dock & navigation commands |
| [`10-datasets-recommender.spec.js`](10-datasets-recommender.spec.js) | Stravl-calibrated personal suggestions (`/personal-suggestions`), curated trip catalog, and dataset attributions |
| [`11-unique-location-photography.spec.js`](11-unique-location-photography.spec.js) | Verified location photography rendering, attribution metadata, and no duplicate/broken images |
| [`12-profile-collapse.spec.js`](12-profile-collapse.spec.js) | Profile menu responsiveness, collapsible sections, and navigation behavior |
| [`13-map-and-notifications.spec.js`](13-map-and-notifications.spec.js) | Interactive Leaflet route map pins/zoom/resize and live notification bell unread sync |
| [`14-profile-and-account.spec.js`](14-profile-and-account.spec.js) | Account profile updates, password strength, OTP security cards, and login activity |
| [`15-discovery-and-roadmap.spec.js`](15-discovery-and-roadmap.spec.js) | Natural-language trip discovery (`/decide`), custom roadmap modification, and date/price optimizer flows |

---

## Running E2E Tests

```bash
# Install Chromium browser binary once if needed
npx playwright install chromium

# Run the entire E2E suite (builds frontend + boots isolated DB & AI stub)
npm run test:e2e

# Run a single spec
npx playwright test e2e/08-multilingual.spec.js
```

Test reports are written to `e2e/results.json` and `e2e/quality-metrics.json` (both gitignored).
