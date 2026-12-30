# TraveX Backend API & Services

The TraveX backend is a Node.js + Express (`CommonJS`) service powering trip discovery, dynamic route & budget planning, atomic seat holds, Razorpay Standard Checkout + webhooks, Brevo transactional Email/SMS OTPs, AI Package Studio, Travion voice/text consultant, Socket.IO + SSE realtime messaging, and MongoDB persistence.

---

## Request Pipeline & Middleware Stack

```mermaid
flowchart TB
    Req["Incoming HTTP / WebSocket Request"] --> RL["requestLog<br/>Assigns X-Request-Id & JSON Log"]
    RL --> Hel["helmet<br/>CSP + Referrer Policy + COOP"]
    Hel --> CORS["cors<br/>Strict Allowlist (Vercel, Render, Localhost)"]
    CORS --> Ver["Version & Capability Headers<br/>X-Api-Version · X-App-Version · X-Realtime-Ws"]
    Ver --> RawOrJson{"Path == /api/webhooks/razorpay?"}
    RawOrJson -- Yes --> Raw["express.raw (256kb)"]
    RawOrJson -- No --> Json["express.json (5mb)"]
    Raw & Json --> Cookie["cookieParser + gzip compression + attachLocale"]
    Cookie --> Uploads["/uploads -> files route (GridFS / Disk / R2)"]
    Cookie --> Health["/health · /api/version · /api/health · /api/health/ready"]
    Cookie --> DbGate{"DB Ready or DB-Optional Path?"}
    DbGate -- "Starting (<=15s wait)" --> Wait["waitForDbReady(15000)"]
    DbGate -- "Unavailable" --> S503["503 DB_UNAVAILABLE"]
    DbGate -- "Ready / Optional" --> CSRF["csrfProtection<br/>HMAC Double-Submit Cookie + Origin Check"]
    CSRF --> Routes["27 Express Route Modules (/api/*)"]
    Routes --> Err["notFound + errorHandler (Scrubbed Telemetry)"]
```

---

## API Route Groups

Mounted in [`src/app.js`](src/app.js):

| Mount Path | Route Module | Highlights |
| --- | --- | --- |
| `/health`, `/api/health`, `/api/health/ready`, `/api/version` | [`src/app.js`](src/app.js) | Zero-DB liveness probe (`/health`), deep DB/cache/observability/realtime readiness (`/api/health`), deployment skew metadata (`/api/version`) |
| `/api/auth` | [`routes/auth.js`](src/routes/auth.js), [`routes/organizerVerification.js`](src/routes/organizerVerification.js) | CSRF token, capability discovery, email/phone OTP registration (`3m` TTL, `6` digits), password/OTP/Google GSI login, `tokenVersion` logout-all, organizer KYC verification & approval tokens |
| `/api/trips` | [`routes/trips.js`](src/routes/trips.js) | Published trip search, facets (`/meta`), home bundle (`/home`), trip detail (`/:slug`) with availability optimization |
| `/api/india` | [`routes/india.js`](src/routes/india.js) | Editorial India directory (`6` landscapes, `10` featured cities, `30` curated places) & `/explore-bundle` |
| `/api/discover` | [`routes/discover.js`](src/routes/discover.js) | NL query interpreter (`/interpret`), preference search (`/search`), grounded Q&A (`/trips/:slug/ask`), Stravl recommender (`/recommend`), `/personal-suggestions`, `/route-prices`, `/weather`, and Travion `/assistant/*` |
| `/api/planner` | [`routes/planner.js`](src/routes/planner.js) | Season advisor, destination explorer, mode comparison, day-wise itinerary builder, checklist, add-ons, budget calculator, package pricing, `/optimize`, saved itineraries & shareable links |
| `/api/bookings` | [`routes/bookings.js`](src/routes/bookings.js) | Atomic seat holds (`MAX_SEATS=10`, `48h` hold expiry), 409 alternative departures, Razorpay checkout order/verify/status, cancellation + auto-refund records, verified post-trip reviews |
| `/api/groups` | [`routes/groups.js`](src/routes/groups.js) | Departure group boards, SSE event stream (`/:departureId/events`), message history, read receipts, mute/leave/join, message reporting |
| `/api/operator` | [`routes/operator/`](src/routes/operator/index.js) | Organizer profile, stats/insights, package CRUD, publish/archive/duplicate, departure scheduling, booking confirm/reject, CSV export, offline payments & Razorpay refund initiation |
| `/api/admin` | [`routes/admin.js`](src/routes/admin.js) | Platform stats, user/operator/package/place/booking/review moderation, organizer verification document review & approval, audit logs, optimization audit & error logs |
| `/api/ai` | [`routes/ai.js`](src/routes/ai.js) | AI Package Studio (`POST /extract-package`) with strict numeric/date grounding |
| `/api/locations` | [`routes/locations.js`](src/routes/locations.js) | Autocomplete, reverse geocoding, OSRM/Mapbox/GraphHopper routing, photo lookup & SSRF-safe Wikimedia thumbnail relay |
| `/api/notifications` | [`routes/notifications.js`](src/routes/notifications.js) | User notification list, unread counter, read sync, SSE live stream (`/stream`) |
| `/api/trusted-contacts` & `/api/shares` | [`routes/trustedContacts.js`](src/routes/trustedContacts.js), [`routes/shares.js`](src/routes/shares.js) | Trusted contact management, trip safety briefing preview & Brevo email/SMS dispatch with delivery tracking |
| `/api/saved` & `/api/organisers` | [`routes/saved.js`](src/routes/saved.js), [`routes/organisers.js`](src/routes/organisers.js) | Saved trips per traveller and public organizer storefronts |
| `/api/reports`, `/api/uploads`, `/uploads` | [`routes/reports.js`](src/routes/reports.js), [`routes/uploads.js`](src/routes/uploads.js), [`routes/files.js`](src/routes/files.js) | Abuse/listing reports, Sharp image sanitization & WebP conversion, GridFS/Disk/R2 file serving |
| `/api/webhooks` | [`routes/webhooks.js`](src/routes/webhooks.js) | Brevo delivery status sync (`/email`, `/brevo`) & raw-body HMAC-verified Razorpay webhooks (`/razorpay`) |

---

## Core Services & Architecture

```mermaid
flowchart LR
    subgraph Intelligence["AI, Discovery & Planning Engines"]
        AI["ai/provider.js + ai/index.js<br/>Anthropic / Gemini / Local NLP + Grounding"]
        DISC["discovery/*<br/>Engine · Interpret · Stravl Recommender"]
        PLAN["planner/*<br/>Budget · DatePricing · Itinerary · AddOns · Compare"]
        OPT["optimizer/*<br/>TripOptimizer · FilterOptimizer · Availability · Hygiene"]
        TRAV["consultant/assistantEngine.js<br/>6-Lang Voice + Text NLU"]
    end

    subgraph Infra["Resilience, Storage & Realtime"]
        CACHE["cache/index.js<br/>L1 LRU + L2 Redis/Valkey + SWR + InvalidationHub"]
        STORE["storage/*<br/>GridFS / Disk / Cloudflare R2 + Fallback Chain"]
        RT["realtime/index.js<br/>Socket.IO (+Redis Adapter) & SSE Streams"]
        OBS["observability/index.js<br/>Sentry + OpenTelemetry + PII Scrubber"]
    end

    subgraph CommsPay["External Gateways"]
        BREVO["brevo/*<br/>Brevo v3 Email & Transactional SMS"]
        RZP["payments/razorpay.js<br/>Orders · Verify · Refunds · Webhooks"]
        GEO["providers/*<br/>OSM/Nominatim/Photon · OSRM · Overpass · Wikidata · Open-Meteo"]
    end
```

### Data Layer (`40` Exported Mongoose Models)

Defined in [`src/models/index.js`](src/models/index.js):
- **Identity & Verification**: `User`, `Operator`, `OperatorVerification`, `OrganizerVerificationRequest`, `OtpRecord`, `PendingRegistration`
- **Marketplace & Bookings**: `TripPackage`, `TripDeparture`, `Booking`, `PaymentOrder`, `PaymentRecord`, `RefundRecord`, `TripAnnouncement`, `Review`, `Report`
- **India Directory & Datasets**: `Landscape`, `Place`, `DatasetSource`, `GeoLocation`, `AttractionPoi`, `TravelDestination`, `PreferenceSignal`, `TourismStatistic`, `TravelActivity`, `ItineraryTemplate`, `MediaAssignment`
- **Groups, Safety & Saved Plans**: `TripGroup`, `GroupMember`, `GroupMessage`, `TrustedContact`, `SharedTrip`, `SavedItinerary`, `SavedRecommendation`
- **Telemetry, Rate Limits & Cache**: `ListingView`, `SearchLog`, `NotificationLog`, `UserNotification`, `AuditLog`, `RateLimitBucket`, `ExternalCache`

> **Zero-config local DB**: In development (`NODE_ENV !== 'production'`), if `MONGODB_URI` is unset or unreachable (unless `ALLOW_EMBEDDED_DB=false`), [`src/config/db.js`](src/config/db.js) boots an embedded WiredTiger instance inside `backend/.data/`. In production, `MONGODB_URI` (MongoDB Atlas replica set for ACID transactions) is required.

---

## Backend CLI Scripts

```bash
npm run dev --prefix backend                 # Start nodemon dev server on :5050
npm run start --prefix backend               # Start production server
npm run seed --prefix backend                # Wipe & reseed demo + curated data (guards against prod)
npm run migrate --prefix backend             # Run idempotent V0.1 foundation migration
npm run ingest:datasets --prefix backend     # Load processed GeoNames, Stravl, Tourism Stats, Starter Pack
npm run ingest:curated-trips --prefix backend # Load 152 pan-India curated itineraries & 8 operators
npm run bootstrap-admin --prefix backend     # Create/promote admin from ADMIN_BOOTSTRAP_* env vars
npm run lint --prefix backend                # Run ESLint (no-await-in-loop, strict checks)
npm test --prefix backend                    # Run all 45 Node test suites sequentially
```
