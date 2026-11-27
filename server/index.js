// SeaSignal backend: vector tiles for the map and live AIS from AISStream.
// The Vite dev server proxies /api to this port (vite.config.js).
import { loadedEnvFiles } from "./env.js";
import express from "express";
import cors from "cors";
import { TILESET_ID, tilesRouter } from "./tiles.js";
import { AisStore } from "./ais/store.js";
import { AisStream } from "./ais/stream.js";
import { aisRouter } from "./ais/router.js";
import { SatCatalog } from "./sat/catalog.js";
import { satRouter } from "./sat/router.js";
import { Detector } from "./det/detector.js";
import { detRouter } from "./det/router.js";
import { CaseStore } from "./cases/cases.js";
import { casesRouter } from "./cases/router.js";

const PORT = Number(process.env.SERVER_PORT || process.env.TILES_PORT) || 3100;

const tiles = tilesRouter();
const store = new AisStore();
const stream = new AisStream({ onPosition: (p) => store.addPosition(p), onStatic: (s) => store.addStatic(s) });
const ais = aisRouter({ store, stream });
const catalog = new SatCatalog();
const sat = satRouter({ catalog });
// cases follow detections: every change to detections re-syncs them
let cases;
const detector = new Detector({ catalog, aisStore: store, onChange: () => cases?.sync() });
cases = new CaseStore({ db: catalog.db, detector, catalog, aisStore: store });
cases.sync();
const det = detRouter({ detector });
const caseApi = casesRouter({ cases });

const app = express();
app.use(cors());
app.use(`/${TILESET_ID}`, tiles.router);
app.use("/ais", ais.router);
app.use("/sat", sat.router);
app.use("/det", det.router);
app.use("/cases", caseApi.router);

const server = app.listen(PORT, () => {
  console.log(`SeaSignal server on http://localhost:${PORT}`);
  console.log(`  tiles  /${TILESET_ID}  (${tiles.file})`);
  console.log(`  AIS    /ais/status, /ais/vessels, /ais/live`);
  console.log(`  sat    /sat/status, /sat/scenes, /sat/passes  (Sentinel-1/2 catalogue)`);
  console.log(`  det    /det/status, /det/detections, /det/chip/:id.png  (vessels on Sentinel-1)`);
  console.log(`  cases  /cases  (opened from radar detections with no AIS)`);
  console.log(`  env    ${loadedEnvFiles.length ? loadedEnvFiles.join(", ") : "no .env file found"}`);
  stream.start();
  catalog.start();
  detector.start();
});

const shutdown = () => {
  stream.stop();
  ais.close();
  server.close();
  store.close();
  detector.close();
  catalog.close();
  tiles.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
