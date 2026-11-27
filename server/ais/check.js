// Quick AISStream throughput check: npm run ais:check [seconds]
// Opens one extra connection (AISStream allows 3 per account), subscribes to the Gulf and to the
// English Channel (a busy, well-covered reference), and counts messages. A healthy stream gives the
// Channel hundreds of messages a second; a trickle there means the network or the service, not the
// Gulf's coverage.
import "../env.js";
import WebSocket from "ws";
import { tlsOptions } from "../net.js";
import { AIS_CONFIG } from "./config.js";

const seconds = Number(process.argv[2]) || 30;
const AREAS = { Gulf: AIS_CONFIG.boundingBoxes[0], "English Channel": [[49.5, -5], [51.5, 2]] };

if (!AIS_CONFIG.apiKey) {
  console.log("AISSTREAM_API_KEY is not set (.env or server/.env).");
  process.exit(1);
}
const counts = Object.fromEntries(Object.keys(AREAS).map((k) => [k, { messages: 0, vessels: new Set() }]));
const inBox = (lat, lon, [[a, b], [c, d]]) => lat >= Math.min(a, c) && lat <= Math.max(a, c) && lon >= Math.min(b, d) && lon <= Math.max(b, d);

const ws = new WebSocket(AIS_CONFIG.url, tlsOptions());
ws.on("open", () => {
  console.log(`Connected. Counting for ${seconds} s…`);
  ws.send(JSON.stringify({ APIKey: AIS_CONFIG.apiKey, BoundingBoxes: Object.values(AREAS), FilterMessageTypes: ["PositionReport", "StandardClassBPositionReport"] }));
});
ws.on("message", (d) => {
  const m = JSON.parse(d);
  if (m.error) return console.log("AISStream error:", m.error), process.exit(1);
  const meta = m.MetaData || {};
  const lat = meta.latitude ?? meta.Latitude;
  const lon = meta.longitude ?? meta.Longitude;
  for (const [name, box] of Object.entries(AREAS)) {
    if (inBox(lat, lon, box)) {
      counts[name].messages++;
      counts[name].vessels.add(meta.MMSI);
    }
  }
});
ws.on("error", (e) => console.log("Connection error:", e.message));
setTimeout(() => {
  for (const [name, c] of Object.entries(counts)) console.log(`${name.padEnd(16)} ${String(c.messages).padStart(6)} messages  ${String(c.vessels.size).padStart(5)} vessels  (${(c.messages / seconds).toFixed(1)}/s)`);
  process.exit(0);
}, seconds * 1000);
