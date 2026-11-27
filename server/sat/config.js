// Sentinel-1 / Sentinel-2 catalogue settings. Overridable from .env (see .env.example).

const num = (name, fallback) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && process.env[name] !== "" ? v : fallback;
};

export const SAT_CONFIG = {
  stacUrl: process.env.CDSE_STAC_URL || "https://stac.dataspace.copernicus.eu/v1/search",
  // same area as live AIS: the Persian Gulf, the Strait of Hormuz and the Gulf of Oman ([w, s, e, n])
  bbox: [47.5, 22.0, 60.5, 30.6],
  missions: {
    S1: { collection: "sentinel-1-grd", label: "Sentinel-1", kind: "Radar (SAR)", repeatDays: 12 },
    S2: { collection: "sentinel-2-l2a", label: "Sentinel-2", kind: "Optical", repeatDays: 10 },
  },
  dbPath: process.env.SAT_DB_PATH || "server/data/sentinel.db",
  // first sync looks this far back; 14 days covers one full repeat cycle of both missions
  lookbackDays: num("SAT_LOOKBACK_DAYS", 14),
  // later syncs re-read this window, because scenes are often published hours after acquisition
  resyncDays: 3,
  syncMinutes: num("SAT_SYNC_MINUTES", 30),
  keepDays: 30,
  // places the app reports passes for
  places: {
    hormuz: { name: "Strait of Hormuz", at: [56.45, 26.55] },
    dubai: { name: "Dubai, Jebel Ali", at: [55.0, 25.05] },
    fujairah: { name: "Fujairah anchorage", at: [56.45, 25.15] },
    abudhabi: { name: "Abu Dhabi", at: [54.3, 24.55] },
  },
};
