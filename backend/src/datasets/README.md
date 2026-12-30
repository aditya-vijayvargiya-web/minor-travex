# TraveX Datasets & Data Provenance

> Why this folder exists: travel recommendations fall apart fast when real geography, synthetic prototypes, and official tourism counts get mixed together. TraveX keeps every data source in its own lane with clear provenance and verification rules.

---

## How TraveX Separates Fact from Fiction

```mermaid
flowchart TB
    subgraph Sources["Upstream Datasets & Live APIs"]
        GN["GeoNames India (IN.zip)<br/>660,068 raw features"]
        MOT["Ministry of Tourism 2026<br/>Official State & ASI Stats"]
        ST["Stravl-Data<br/>80,301 Traveler Profiles"]
        CUR["152 Curated India Routes<br/>Pan-India Itineraries"]
        SP["Starter Travel Pack<br/>Destinations, POIs, Templates"]
        WL["Wanderlust AI Dataset<br/>Synthetic CSV (No Coords)"]
    end

    subgraph Policy["Verification Policy Gate"]
        VF["verified_factual<br/>Coordinates + Ground Truth"]
        SA["statistical_aggregate<br/>Macro Trends Only"]
        EP["empirical_preference<br/>Scoring Calibration"]
        CM["curated_marketplace<br/>Verified Regional Operators"]
        CS["curated_starter<br/>verify_before_display"]
        US["unverified_synthetic<br/>Quarantined Experimental"]
    end

    GN --> VF
    MOT --> SA
    ST --> EP
    CUR --> CM
    SP --> CS
    WL --> US

    VF --> DB[("MongoDB Collections<br/>GeoLocation · Place · TravelDestination")]
    SA --> DB2[("TourismStatistic")]
    EP --> DB3[("PreferenceSignal")]
    CM --> DB4[("Operator · TripPackage · TripDeparture")]
    CS --> DB5[("AttractionPoi · TravelActivity · ItineraryTemplate")]
    US -. "Strictly quarantined (never shown as verified fact)" .-> DB6[("Quarantined Hint Bucket")]
```

---

## Processed Dataset Catalog

All compact, cleaned catalogs live inside [`processed/`](processed/) so deployments on Render and Vercel start fast without bundling multi-gigabyte raw dumps.

| File | Records | Source & License | Verification Policy | What It Powers |
| --- | ---: | --- | --- | --- |
| [`geonames_top_india.json`](processed/geonames_top_india.json) | `1,500` | [GeoNames India](https://download.geonames.org/export/dump/IN.zip) (CC BY 4.0) — distilled from `660,068` raw features (`3,349` India candidates) | `verified_factual` | City/town autocomplete, state lookups, route coordinate grounding |
| [`stravl_model.json`](processed/stravl_model.json) | `80,301` | [Stravl-Data](https://github.com/Stravl/Stravl-Data) (Permissive Open Data) | `empirical_preference` | Calibrates budget, season, scenery, activity, and safety affinity weights |
| [`india_tourism_stats_2026.json`](processed/india_tourism_stats_2026.json) | `232` | Ministry of Tourism, Govt. of India (NDSAP) | `statistical_aggregate` | State/UT DTV & FTV figures (2024–2025) and ASI monument visitor stats (never shown as live ratings) |
| [`curated_trips_india.json`](processed/curated_trips_india.json) | `152` | Normalized pan-India multi-stop CSV catalog (`8` verified regional operators) | `curated_marketplace` | Real multi-stop itineraries and upcoming departures across India |
| [`starter_pack_cleaned.json`](processed/starter_pack_cleaned.json) | `135` | Travel App Starter Datasets (`40` destinations, `68` attractions, `15` activities, `12` itinerary templates) + `15` preference weights | `curated_starter` / `synthetic_taxonomy` | Illustrative structural day templates (`isConfirmedSchedule=false`) and `verify_before_display` POIs until OSM/Wikidata enrichment |
| [`wanderlust_india_cleaned.json`](processed/wanderlust_india_cleaned.json) | `6` | [Wanderlust AI Dataset](https://huggingface.co/datasets/Omerinbar/wanderlust-ai-dataset) (`808` source rows, MIT) | `unverified_synthetic` | Quarantined experimental hints kept strictly separate from factual ground truth |
| [`central_image_registry.json`](processed/central_image_registry.json) | — | Wikimedia Commons & curated attribution metadata | `verified_factual` | Unique, attributed destination, landscape, place, landmark, and operator photography |
| [`verified_location_photos.json`](processed/verified_location_photos.json) | — | Wikimedia Commons photo index | `verified_factual` | Location photo lookup fallback with credit and license preservation |
| [`verified_stop_coords.json`](processed/verified_stop_coords.json) | — | GeoNames + curated stop coordinates | `verified_factual` | Exact stop lat/lng coordinates for curated trip routes |
| [`sources_meta.json`](processed/sources_meta.json) | `10` | Attribution & licensing manifest | Registry | Serves transparent dataset attributions via API and UI |

---

## Ingestion & Rebuild Scripts

| Script | Purpose | Command |
| --- | --- | --- |
| [`ingestDatasets.js`](ingestDatasets.js) | Idempotently loads `DatasetSource`, `GeoLocation`, `TourismStatistic`, `PreferenceSignal`, `TravelDestination`, `AttractionPoi`, `TravelActivity`, and `ItineraryTemplate` into MongoDB | `npm run ingest:datasets --prefix backend` |
| [`ingestCuratedTrips.js`](ingestCuratedTrips.js) | Idempotently creates the `8` verified regional partner operators, `152` published `TripPackage` entries, and bookable `TripDeparture` batches, then links matching `Place` refs | `npm run ingest:curated-trips --prefix backend` |
| [`indiaCatalog.js`](indiaCatalog.js) | Pan-India destination catalog definitions (states, regions, landscape tags, coordinates) | Used by `ingestDatasets.js` and `recommender.js` |
| [`buildProcessedCatalog.js`](buildProcessedCatalog.js) | Rebuilds cleaned JSON catalogs from raw `.local` datasets when present | `node backend/src/datasets/buildProcessedCatalog.js` |
| [`buildCuratedTripsCatalog.js`](buildCuratedTripsCatalog.js) | Rebuilds `processed/curated_trips_india.json` from raw CSV + verified coords | `node backend/src/datasets/buildCuratedTripsCatalog.js` |
| [`buildVerifiedPhotosCatalog.js`](buildVerifiedPhotosCatalog.js) | Builds verified location photography metadata index | `node backend/src/datasets/buildVerifiedPhotosCatalog.js` |
| [`allocatePlatformMedia.js`](allocatePlatformMedia.js) | Allocates non-repeating images across entities into `central_image_registry.json` | `node backend/src/datasets/allocatePlatformMedia.js` |
