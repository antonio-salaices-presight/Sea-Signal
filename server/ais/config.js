// AIS settings. Everything can be overridden from .env (see .env.example).

const num = (name, fallback) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && process.env[name] !== "" ? v : fallback;
};

export const AIS_CONFIG = {
  apiKey: process.env.AISSTREAM_API_KEY || "",
  url: process.env.AISSTREAM_URL || "wss://stream.aisstream.io/v0/stream",
  // The Persian Gulf, the Strait of Hormuz and the Gulf of Oman. AISStream wants [lat, lon] corners.
  boundingBoxes: [[[22.0, 47.5], [30.6, 60.5]]],
  messageTypes: ["PositionReport", "StandardClassBPositionReport", "ExtendedClassBPositionReport", "ShipStaticData", "StaticDataReport"],
  dbPath: process.env.AIS_DB_PATH || "server/data/ais.db",
  // a vessel counts as active if heard from within this window
  activeMinutes: num("AIS_ACTIVE_MINUTES", 60),
  // positions older than this are deleted. Radar passes are matched against AIS at their image time,
  // and Sentinel-1 passes are processed up to 3 days back, so keep more than that.
  retentionHours: num("AIS_RETENTION_HOURS", 96),
  // store a track point at most this often per vessel, unless its course changes a lot
  trackIntervalSec: num("AIS_TRACK_INTERVAL_SEC", 30),
  trackTurnDeg: 15,
  // live updates to browsers are batched
  broadcastMs: 2000,
  backoff: { minMs: 1000, maxMs: 60000, authErrorMs: 5 * 60000 },
};
