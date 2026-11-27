# SeaSignal

Prototype of an AI-powered maritime domain awareness platform. It cross-checks AIS, satellite detections and map layers, and gives analysts a ranked queue of cases with evidence, innocent explanations and suggested actions from an action agent.

Vessels on the map are **live AIS** from [AISStream.io](https://aisstream.io) for the Persian Gulf, the Strait of Hormuz and the Gulf of Oman. Everything else is still demo data.

**Cases are fictional.** The cases, their vessels (AIS-0412 and so on), the lanes, zones and coverage line are invented: they are not the traffic separation scheme and must not be used for navigation. Without an AISStream key the map falls back to fictional vessels too. Nothing connects to satellite or registry services.

## Run

```bash
npm install
cp .env.example .env   # then paste your AISStream key into AISSTREAM_API_KEY
npm run server   # terminal 1: tiles + live AIS on :3100
npm run dev      # terminal 2: http://localhost:5173
npm run build    # production build in dist/
```

Get a free key at aisstream.io (sign in, then API Keys). Without it the server still serves tiles and the
map shows demo vessels.

Needs Node 18 or newer. The map uses the same setup as `3d-map/`: OpenMapTiles vector tiles read from
`3d-map/src/assets/gcc-states.mbtiles` by the Express server, which Vite proxies at `/api`. Point
`MBTILES_PATH` at another `.mbtiles` file to use different tiles. Map labels load their fonts from
fonts.openmaptiles.org, so they need a network connection.

## What you can do

- **Operations:** see the map and the ranked case queue, select a case, and review its facts, innocent explanations and evidence.
- **Live AIS:** every vessel in the Gulf and the Gulf of Oman, updated every 2 seconds. Click one for its details and its last 6 hours of track. The Hormuz and Gulf buttons jump between the two views.
- **Sentinel passes:** footprints of every Sentinel-1 radar and Sentinel-2 optical scene over the Gulf in the last 24 h, 3 or 7 days, from the public Copernicus catalogue. Click one for its time, orbit, publishing delay and quicklook. The last radar pass over Hormuz and the next expected one are on the Operations page, and revisit and latency per mission on Sources.
- **Radar cases:** every possibly dark vessel opens a real case (R-0001, R-0002…) in the queue, with the measured facts, the radar chip as evidence, innocent explanations and ranked actions. Start review, escalate, close and action approvals are saved on the server. A case closes itself if AIS later explains the detection or it turns out to be a fixed structure. The illustrative cases stay, tagged Demo.
- **Radar detections:** every Sentinel-1 pass over the Strait of Hormuz is scanned for vessels and each one is matched to AIS at the image time. Grey: no AIS match but AIS coverage too thin to judge. Red: possibly dark, no AIS while AIS was reporting enough vessels nearby. Ring: matched to AIS. Click one for the radar chip, size and match.
- **Map:** pan and zoom. Past zoom 11 the camera tilts and vessels appear as 3D models; zoom back out for the flat view. Replay the selected case's AIS track at 1×, 2× or 4×.
- **Suggested actions:** approve or dismiss each action. Approving sends nothing in this demo.
- **Case status:** start review, escalate, close as explained, or copy a report.
- **Briefing, Vessels, Sources:** a shift summary built from open cases, a vessel table, and the data sources with their limits.
- **Settings:** minimum confidence and minimum gap or stop hide cases below the levels you set. The audit log records every action.

## Structure

```
server/
  index.js             Express server: tiles and the AIS API
  tiles.js             serves the .mbtiles vector tiles (as in 3d-map)
  ais/
    stream.js          AISStream WebSocket client, reconnects with backoff
    parse.js           AIS messages to position and static records
    store.js           latest state in memory, tracks in SQLite (server/data/ais.db)
    router.js          /ais/status, /ais/vessels, /ais/vessels/:mmsi/track, /ais/live (SSE)
  sat/
    catalog.js         Sentinel-1/2 scenes from the Copernicus STAC catalogue, in SQLite
    router.js          /sat/status, /sat/scenes, /sat/passes
  det/
    detector.js        per pass: fetch tiles, detect, drop land, match AIS, mark fixed structures
    cfar.js            CFAR ship detector on 10 m VV tiles
    copernicus.js      OAuth token and Process API requests
    water.js           land and coast mask from the map's water polygons
    match.js           AIS position at the image time, nearest-first matching
    router.js          /det/status, /det/detections, /det/chip/:id.png, POST /det/run, POST /det/rematch
  cases/
    cases.js           cases from dark detections: content built from the detection, analyst state stored
    router.js          GET /cases, PATCH /cases/:id
  net.js               outbound HTTPS, with EXTRA_CA_CERTS for TLS-inspecting proxies
src/
  data.js              fictional vessels, lanes, zones, cases and tracks ([lng, lat])
  ais/client.js        live AIS in the browser: initial fetch, then server-sent events
  sat/client.js        Sentinel footprints and passes in the browser
  det/client.js        radar detections in the browser
  cases/client.js      radar cases, saving the analyst's decisions
  map/
    config.js          zoom thresholds for 3D, replay timing
    style.js           base map style on the OpenMapTiles schema
    theme.js           reads the IPDS tokens as map colours, follows light/dark
    overlays.js        lanes, zones, vessels, case geometry, replay layers
    vessels3d.js       Three.js vessel models on a MapLibre custom layer
    tracking.js        track replay engine (port of 3d-map's MapTracking)
  components/
    MapView.jsx        MapLibre map, pins, 3D mode and the replay player
    CaseDetail.jsx     case facts, evidence and suggested actions
  views/               one file per screen
  App.jsx              navigation, state and analyst actions
  theme/               Presight IPDS v3 tokens, overrides and the Geist font
  styles.css           app styles on the IPDS tokens
```

## AIS backend

The browser never talks to AISStream: AISStream does not allow browser connections, and the key stays on
the server. The server subscribes once for the whole area, keeps the latest state of every vessel in
memory, writes at most one track point per vessel every 30 seconds (or on a sharp turn) to SQLite, and
deletes points older than 48 hours. Browsers get one `GET /api/ais/vessels` and then batched updates
every 2 seconds over `GET /api/ais/live`. Limits and windows are in `.env.example`.

AISStream is terrestrial AIS from volunteer receivers: coverage is good near the UAE ports and thinner in
the open Gulf and mid-strait, and it has no satellite AIS. Check AISStream's terms before any commercial
use; a product will need a licensed feed. Only `server/ais/stream.js` needs to change to swap providers.

## Sentinel catalogue

The server reads the public Copernicus Data Space STAC catalogue (no credentials) every 30 minutes for
Sentinel-1 GRD and Sentinel-2 L2A scenes over the Gulf, keeps 30 days in `server/data/sentinel.db`, and
works out, for a place, the passes over it, the typical gap between them, how long scenes take to be
published, and the next expected pass (a past pass plus the 12-day Sentinel-1 or 10-day Sentinel-2 repeat
cycle; acquisition plans can change, so it is an estimate). No imagery is downloaded yet: detecting
vessels on the scenes and matching them to AIS is the next phase and needs a Copernicus OAuth client.

## Radar vessel detection

With a Copernicus OAuth client in `.env` (`CDSE_CLIENT_ID`, `CDSE_CLIENT_SECRET`), the server checks
every 30 minutes for new Sentinel-1 passes over the watched areas (`server/det/config.js`, Hormuz by
default) from the last 3 days. For each one it requests 10 m VV tiles from the Sentinel Hub Process
API (about 220 processing units and two minutes per pass over Hormuz), runs a CFAR detector, drops
targets on land or within 300 m of the coast, merges split targets, keeps a 640 m image chip of each,
and matches them with AIS positions interpolated to the image time (within 1.5 km). A target seen at the
same spot on at least 3 passes over 5 days or more is marked as a fixed structure (one repeat is not
enough: ships stay at anchor for days). Results are in `server/data/sentinel.db`.

Each possibly dark detection opens a case. Priority comes from the estimated length (100 m or more is
high, under 30 m low), and confidence from how bright the target is against the sea, how many AIS
vessels were reporting nearby, and whether any AIS vessel was close. `POST /det/rematch` re-matches every
stored detection with AIS without fetching imagery again (no cost), which closes cases that late AIS
explains.

What it cannot do: Sentinel-1 sees the strait about every 36 hours, so this reviews the past rather than
alerting live; boats under about 15–20 m are often missed; and "possibly dark" is only as good as the
AIS coverage, which is why thin coverage gives "unverified" instead.

## Connecting the rest

Replace the remaining exports in `src/data.js` (cases, lanes, zones) with calls to the backend. Use licensed AIS feeds and public or licensed imagery within their terms. The action suggestions here are static examples; a real agent should only use the case evidence, cite it, and leave approval to the analyst.
