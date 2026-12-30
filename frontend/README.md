# TraveX Frontend Application

A responsive, multilingual React 19 + Vite 8 + Tailwind CSS v4 Single Page Application featuring lazy-loaded route bundles, interactive Leaflet route maps, custom SVG/GSAP landscape scenes, a 6-language i18n layer, cold-start server wake handling, and **Travion**, the voice/text AI travel consultant.

---

## Frontend Architecture

```mermaid
flowchart TB
    Main["main.jsx + i18n/index.js<br/>React 19 Root + 6-Lang Init"] --> App["App.jsx<br/>AssistantProvider + RouteChunkErrorBoundary"]
    App --> Wake["ServerWakeupBanner.jsx<br/>Deduplicated /api/health Backoff Gate"]
    App --> Voice["VoiceAssistantWidget.jsx<br/>Travion Voice + Chat Drawer"]

    App --> Public["PublicLayout<br/>Navbar + CompareTray + FlightCursor + Footer"]
    App --> OpGuard["RequireRole(['operator'])<br/>OperatorLayout"]
    App --> AdGuard["RequireRole(['admin'])<br/>AdminPage"]

    Public --> Home["Home · Trips · Explore India · Cities · Places"]
    Public --> Plan["PlanYourTrip · Decide · Compare · Suggestions"]
    Public --> Book["TripDetail · Book · Booking · MyTrips · TripGroup · Account"]

    OpGuard --> OpViews["Overview · Profile · Packages · Editor · AI Studio · Bookings · Insights · Groups"]
    AdGuard --> AdViews["Stats · Users · Operators · Organizer KYC Requests · Packages · Moderation · Audit"]
```

---

## Highlights & Subsystems

### 1. Cold-Start Resilience & API Client (`src/lib/api.js` & `src/lib/serverWakeup.js`)
- Automatically fetches and caches HMAC-signed `X-CSRF-Token` headers before mutations and retries once on token rotation.
- Coalesces concurrent `/api/health` polls across mounted views with exponential backoff (`HEALTH_RETRY_DELAYS_MS`) when Render free-tier containers are waking from sleep, displaying [`ServerWakeupBanner.jsx`](src/components/ServerWakeupBanner.jsx) with live progress and retry controls.
- Tracks server deployment version headers (`X-Api-Version`, `X-Deployment-Id`) and automatically recovers from stale chunk errors via `RouteChunkErrorBoundary`.

### 2. Six-Language Localization (`src/i18n/` & `src/locales/`)
Supports instant runtime switching across **6 Indian languages** and **9 namespaces** (`common`, `auth`, `dashboard`, `trips`, `itinerary`, `comparison`, `explore`, `addons`, `budget`):
- `en` — English (`en-IN`)
- `hi` — हिन्दी (`hi-IN`)
- `mr` — मराठी (`mr-IN`)
- `te` — తెలుగు (`te-IN`)
- `ml` — മലയാളം (`ml-IN`)
- `gu` — ગુજરાતી (`gu-IN`)

All non-English packs load lazily via `import.meta.glob` and are parity-tested in [`test/i18n.test.js`](test/i18n.test.js).

### 3. Travion AI Voice & Chat Assistant (`src/components/assistant/` & `src/lib/voice/`)
- Conversational floating drawer with starter prompts, live interim speech recognition, text-to-speech playback (`Zephyr`, `Aoede`, `Kore`, `Puck` studio voices or ranked browser neural voices), inline trip/mode/itinerary cards, one-click itinerary save confirmation, and outside-scroll auto-docking.

### 4. Interactive Maps & Illustrated Motion (`src/components/DynamicRouteMap.jsx` & `src/scenes/`)
- **Maps**: Zero-key Leaflet + OpenStreetMap / Esri Street tiles with draggable route pins, waypoint autocomplete, zoom controls, resizable map canvas (`240px`–`760px`), and route geometry rendering.
- **Scenes**: Dedicated SVG landscape & city scenes ([`scenes/landscapes.jsx`](src/scenes/landscapes.jsx), [`scenes/cities.jsx`](src/scenes/cities.jsx)) with GSAP scroll parallax in [`motion/useSceneMotion.js`](src/motion/useSceneMotion.js) that automatically respects `prefers-reduced-motion`.

---

## Routes Summary

| Scope | Paths |
| --- | --- |
| **Public Discovery** | `/`, `/trips`, `/india`, `/cities`, `/places/:slug`, `/compare`, `/plan`, `/decide`, `/personal-suggestions`, `/trips/:slug`, `/organisers/:slug`, `/how-it-works`, `/about`, `/partners` |
| **Auth** | `/login`, `/register`, `/forgot-password`, `/reset-password` |
| **Traveller (Protected)** | `/trips/:slug/book`, `/bookings/:id`, `/groups/:departureId`, `/me/trips`, `/account` |
| **Organizer (Protected)** | `/operator`, `/operator/profile`, `/operator/packages`, `/operator/packages/new`, `/operator/packages/:id`, `/operator/studio`, `/operator/bookings`, `/operator/departures/:id`, `/operator/insights`, `/operator/groups/:departureId` |
| **Admin (Protected)** | `/admin/*` |

---

## Frontend Scripts

```bash
npm run dev --prefix frontend      # Vite dev server on :5173 (proxies /api, /uploads, /socket.io -> :5050)
npm run build --prefix frontend    # Production build into frontend/dist/ (chunks: react, gsap, vendor)
npm run preview --prefix frontend  # Preview built bundle locally
npm run lint --prefix frontend     # Run ESLint across src/
npm test --prefix frontend         # Run 10 Node unit test files (47 test cases)
```
