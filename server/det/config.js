// Vessel detection on Sentinel-1 radar and matching with AIS. Overridable from .env (see .env.example).

const num = (name, fallback) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && process.env[name] !== "" ? v : fallback;
};

export const DET_CONFIG = {
  clientId: (process.env.CDSE_CLIENT_ID || "").trim(),
  clientSecret: (process.env.CDSE_CLIENT_SECRET || "").trim(),
  tokenUrl: "https://identity.dataspace.copernicus.eu/auth/realms/CDSE/protocol/openid-connect/token",
  processUrl: "https://sh.dataspace.copernicus.eu/api/v1/process",

  // areas watched, [w, s, e, n]. Each 10 m pass over Hormuz costs about 220 processing units.
  aois: [{ id: "hormuz", name: "Strait of Hormuz", bbox: [55.9, 26.0, 56.9, 26.8] }],
  resolutionM: 10,
  tileDeg: 0.2, // about 2000 x 2200 px at 10 m, under the 2500 px Process API limit
  overlapPx: 30, // tiles overlap so a vessel on a seam is seen whole; each keeps only its core

  // CFAR: a pixel is a target when it stands out from the sea around it (in dB)
  cfar: {
    guardPx: 5, // ring around the pixel left out of the background (the vessel itself)
    windowPx: 20, // background half-width: 200 m each side at 10 m
    k: 4, // threshold = background mean + k * background std
    floorDb: 0, // and never below this: ships are bright, calm-sea speckle is not
    peakDb: 3, // a target's brightest pixel must reach this
    minPixels: 2,
    maxLengthM: 450, // longer than any vessel: land, a breakwater or a platform complex
    minValidShare: 0.6, // background mostly inside the swath
  },
  coastBufferM: 300, // targets this close to land are left out (ports, rocks, piers)

  // matching
  match: {
    maxDistanceM: 1500, // moving ships appear shifted in SAR azimuth, by hundreds of metres
    windowMin: 60, // AIS positions looked at on each side of the image time
    deadReckonMin: 30, // extrapolate from a single AIS point at most this far
    minCoverageVessels: 5, // fewer AIS vessels than this near the image time: AIS cannot vouch
  },
  // A platform, buoy or wreck shows up at the same spot pass after pass. So can a ship at anchor for a
  // day or two, so one repeat is not enough: it takes this many passes spanning this many days.
  fixed: { radiusM: 120, minPasses: 3, minSpanDays: 5 },

  lookbackDays: num("DET_LOOKBACK_DAYS", 3), // passes older than this are not processed
  maxPassesPerRun: 3,
  intervalMinutes: num("DET_INTERVAL_MINUTES", 30),
  chipPx: 64, // image chip kept for each detection: 640 m across at 10 m
};
