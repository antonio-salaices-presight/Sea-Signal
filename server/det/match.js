// Matches radar targets with AIS at the moment of the image. Each AIS vessel's position at that time
// is interpolated between its reports on either side, or dead-reckoned from one nearby report. Pairs
// are taken greedily, closest first, one target per vessel. Whether a lone target is a "dark" vessel
// depends on AIS coverage at that time: with too few AIS vessels around, AIS cannot vouch either way.
import { DET_CONFIG } from "./config.js";

const R = 6371000;
const rad = (d) => (d * Math.PI) / 180;

export function distanceM(a, b) {
  const dLat = rad(b[1] - a[1]);
  const dLon = rad(b[0] - a[0]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Position of a vessel at time t from its reports, or null when they are too far from t. */
export function positionAt(points, t, cfg = DET_CONFIG.match) {
  let before = null;
  let after = null;
  for (const p of points) {
    if (p.ts <= t && (!before || p.ts > before.ts)) before = p;
    if (p.ts >= t && (!after || p.ts < after.ts)) after = p;
  }
  if (before && after && after.ts - before.ts <= cfg.windowMin * 2 * 60000) {
    const k = after.ts === before.ts ? 0 : (t - before.ts) / (after.ts - before.ts);
    return { at: [before.lon + (after.lon - before.lon) * k, before.lat + (after.lat - before.lat) * k], how: "interpolated", gapMin: Math.max(t - before.ts, after.ts - t) / 60000 };
  }
  const near = [before, after].filter(Boolean).sort((a, b) => Math.abs(a.ts - t) - Math.abs(b.ts - t))[0];
  if (!near) return null;
  const dtS = (t - near.ts) / 1000;
  if (Math.abs(dtS) > cfg.deadReckonMin * 60) return null;
  if (near.sog == null || near.cog == null || near.sog < 0.5) return { at: [near.lon, near.lat], how: "last report", gapMin: Math.abs(dtS) / 60 };
  const d = near.sog * 0.514444 * dtS;
  const dLat = (d * Math.cos(rad(near.cog))) / 110574;
  const dLon = (d * Math.sin(rad(near.cog))) / (111320 * Math.cos(rad(near.lat)));
  return { at: [near.lon + dLon, near.lat + dLat], how: "dead reckoning", gapMin: Math.abs(dtS) / 60 };
}

/**
 * @param targets [{ id, lon, lat }]
 * @param aisRows AIS reports around the image time: [{ mmsi, ts, lat, lon, sog, cog }]
 * @returns {{ coverage, matches: Map<targetId, { mmsi, distanceM, how }>, nearest: Map<targetId, { mmsi, distanceM }> }}
 */
export function matchTargets(targets, aisRows, t, cfg = DET_CONFIG.match) {
  const byVessel = new Map();
  for (const r of aisRows) {
    if (!byVessel.has(r.mmsi)) byVessel.set(r.mmsi, []);
    byVessel.get(r.mmsi).push(r);
  }
  const vessels = [];
  for (const [mmsi, pts] of byVessel) {
    const p = positionAt(pts, t, cfg);
    if (p) vessels.push({ mmsi, ...p });
  }
  const pairs = [];
  const nearest = new Map();
  for (const tg of targets) {
    for (const v of vessels) {
      const d = distanceM([tg.lon, tg.lat], v.at);
      if (d <= cfg.maxDistanceM) pairs.push({ tg, v, d });
      const n = nearest.get(tg.id);
      if (!n || d < n.distanceM) nearest.set(tg.id, { mmsi: v.mmsi, distanceM: Math.round(d) });
    }
  }
  pairs.sort((a, b) => a.d - b.d);
  const usedT = new Set();
  const usedV = new Set();
  const matches = new Map();
  for (const { tg, v, d } of pairs) {
    if (usedT.has(tg.id) || usedV.has(v.mmsi)) continue;
    usedT.add(tg.id);
    usedV.add(v.mmsi);
    matches.set(tg.id, { mmsi: v.mmsi, distanceM: Math.round(d), how: v.how, aisAt: v.at });
  }
  return { coverage: vessels.length, matches, nearest };
}
