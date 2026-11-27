// Sentinel-1 and Sentinel-2 acquisitions over the area, from the Copernicus Data Space STAC catalogue
// (public: searching needs no credentials). Scenes are kept in SQLite and re-synced every
// SAT_SYNC_MINUTES. Phase 1 only reads the catalogue; no imagery is downloaded.

import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import polygonClipping from "polygon-clipping";
import { requestJson } from "../net.js";
import { SAT_CONFIG } from "./config.js";

const DAY = 864e5;

export class SatCatalog {
  constructor({ log = console } = {}) {
    this.log = log;
    fs.mkdirSync(path.dirname(SAT_CONFIG.dbPath), { recursive: true });
    this.db = new Database(SAT_CONFIG.dbPath);
    this.db.pragma("journal_mode = WAL");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS scenes (
        id TEXT PRIMARY KEY, mission TEXT NOT NULL, platform TEXT, start INTEGER NOT NULL, end_at INTEGER,
        published INTEGER, orbit_state TEXT, rel_orbit INTEGER, abs_orbit INTEGER, datatake TEXT,
        product TEXT, mode TEXT, cloud REAL, tile TEXT, thumb TEXT, footprint TEXT NOT NULL, bbox TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS scenes_start ON scenes (start);
    `);
    this.q = {
      upsert: this.db.prepare(`INSERT OR REPLACE INTO scenes VALUES (@id, @mission, @platform, @start, @end_at, @published, @orbit_state, @rel_orbit, @abs_orbit, @datatake, @product, @mode, @cloud, @tile, @thumb, @footprint, @bbox)`),
      since: this.db.prepare("SELECT * FROM scenes WHERE start >= ? ORDER BY start DESC"),
      latest: this.db.prepare("SELECT MAX(start) AS t FROM scenes WHERE mission = ?"),
      prune: this.db.prepare("DELETE FROM scenes WHERE start < ?"),
      count: this.db.prepare("SELECT mission, COUNT(*) AS n FROM scenes GROUP BY mission"),
    };
    this.status = { source: "Copernicus Data Space (STAC)", lastSyncAt: null, lastSyncScenes: 0, syncing: false, error: null };
    this.timer = null;
  }

  start() {
    const run = () => this.sync().catch(() => {});
    run();
    this.timer = setInterval(run, SAT_CONFIG.syncMinutes * 60000);
  }

  async sync() {
    if (this.status.syncing) return;
    this.status.syncing = true;
    const empty = !this.q.latest.get("S1").t && !this.q.latest.get("S2").t;
    const from = new Date(Date.now() - (empty ? SAT_CONFIG.lookbackDays : SAT_CONFIG.resyncDays) * DAY);
    let n = 0;
    try {
      for (const [mission, m] of Object.entries(SAT_CONFIG.missions)) {
        const features = await this.search(m.collection, from);
        const rows = features.map((f) => toRow(mission, f)).filter(Boolean);
        this.db.transaction(() => rows.forEach((r) => this.q.upsert.run(r)))();
        n += rows.length;
      }
      this.q.prune.run(Date.now() - SAT_CONFIG.keepDays * DAY);
      Object.assign(this.status, { lastSyncAt: Date.now(), lastSyncScenes: n, error: null });
      this.log.info(`[sat] synced ${n} scenes since ${from.toISOString().slice(0, 10)}`);
    } catch (e) {
      this.status.error = e.message;
      this.log.error("[sat] sync failed:", e.message);
      throw e;
    } finally {
      this.status.syncing = false;
    }
  }

  /** All pages of a STAC search. The API pages with a POST "next" link carrying a token. */
  async search(collection, from) {
    let body = { collections: [collection], bbox: SAT_CONFIG.bbox, datetime: from.toISOString() + "/..", limit: 200 };
    const out = [];
    for (let page = 0; page < 50; page++) {
      const j = await requestJson(SAT_CONFIG.stacUrl, { method: "POST", body });
      out.push(...(j.features || []));
      const next = j.links?.find((l) => l.rel === "next");
      if (!next?.body) break;
      body = next.body;
    }
    return out;
  }

  /**
   * One footprint per pass: the scenes of a datatake (consecutive Sentinel-1 slices, or the tiles of
   * a Sentinel-2 strip) unioned into a single shape, so the map shows swaths instead of a grid.
   */
  passFootprints(hours, mission) {
    const groups = new Map();
    for (const r of this.q.since.all(Date.now() - hours * 3600000)) {
      if (mission && r.mission !== mission) continue;
      const key = `${r.platform}|${r.datatake || r.abs_orbit}`;
      const g = groups.get(key) || { key, rows: [] };
      g.rows.push(r);
      groups.set(key, g);
    }
    const out = [];
    for (const { key, rows } of groups.values()) {
      rows.sort((a, b) => a.start - b.start);
      // consecutive scenes touch without overlapping; grow each by 1% so the union closes the seams
      const polys = rows.map((r) => rings(JSON.parse(r.footprint))).flat().map((poly) => poly.map((ring) => grow(ring, 1.01)));
      let geometry;
      try {
        const merged = polygonClipping.union(...polys.map((p) => [p]));
        geometry = { type: "MultiPolygon", coordinates: merged.map((poly) => poly.map((ring) => ring.map(([x, y]) => [round4(x), round4(y)]))) };
      } catch {
        geometry = { type: "MultiPolygon", coordinates: polys };
      }
      const first = rows[0];
      const clouds = rows.map((r) => r.cloud).filter((c) => c != null);
      out.push({
        key,
        mission: first.mission,
        platform: first.platform,
        start: first.start,
        end: rows[rows.length - 1].end_at,
        published: Math.max(...rows.map((r) => r.published || 0)) || null,
        orbit: first.orbit_state,
        relOrbit: first.rel_orbit,
        scenes: rows.length,
        cloud: clouds.length ? Math.round(clouds.reduce((a, c) => a + c, 0) / clouds.length) : null,
        thumb: rows.find((r) => r.thumb)?.thumb || null,
        geometry,
      });
    }
    return out.sort((a, b) => b.start - a.start);
  }

  /** Scenes acquired within the last `hours`, newest first. */
  scenes(hours) {
    return this.q.since.all(Date.now() - hours * 3600000).map(publicScene);
  }

  /**
   * Passes over a point: scenes whose footprint contains it, grouped by datatake (one pass can be
   * several consecutive scenes). Estimates the next pass of each mission from the repeat cycle.
   */
  passesAt([lon, lat], days = SAT_CONFIG.lookbackDays) {
    const rows = this.q.since.all(Date.now() - days * DAY).filter((r) => {
      const [w, s, e, n] = JSON.parse(r.bbox);
      return lon >= w && lon <= e && lat >= s && lat <= n && contains(JSON.parse(r.footprint), lon, lat);
    });
    const passes = new Map();
    for (const r of rows) {
      const key = r.platform + "|" + (r.datatake || r.abs_orbit);
      const p = passes.get(key);
      if (!p || r.start < p.start) passes.set(key, { mission: r.mission, platform: r.platform, start: r.start, published: r.published, orbit: r.orbit_state, relOrbit: r.rel_orbit, cloud: r.cloud, id: r.id });
    }
    const list = [...passes.values()].sort((a, b) => b.start - a.start);
    const summary = {};
    for (const [mission, m] of Object.entries(SAT_CONFIG.missions)) {
      const mine = list.filter((p) => p.mission === mission);
      const gaps = mine.slice(1).map((p, i) => (mine[i].start - p.start) / 3600000).filter((h) => h > 1);
      const latency = mine.filter((p) => p.published).map((p) => (p.published - p.start) / 60000);
      // each satellite repeats its ground track every repeatDays: past pass + n cycles = next
      const now = Date.now();
      const next = mine
        .map((p) => {
          let t = p.start;
          while (t <= now) t += m.repeatDays * DAY;
          return { ...p, expected: t };
        })
        .sort((a, b) => a.expected - b.expected)[0];
      summary[mission] = {
        label: m.label,
        kind: m.kind,
        passes: mine.length,
        last: mine[0] || null,
        medianGapHours: median(gaps),
        medianLatencyMinutes: median(latency),
        nextExpected: next ? { at: next.expected, platform: next.platform, basis: `${m.repeatDays}-day repeat of the ${fmtDate(next.start)} pass` } : null,
      };
    }
    return { at: [lon, lat], days, passes: list.slice(0, 60), summary };
  }

  counts() {
    return Object.fromEntries(this.q.count.all().map((r) => [r.mission, r.n]));
  }

  close() {
    clearInterval(this.timer);
    this.db.close();
  }
}

function toRow(mission, f) {
  const p = f.properties || {};
  if (!f.geometry || !p.datetime) return null;
  const thumb = f.assets?.thumbnail?.href || f.assets?.QUICKLOOK?.href || null;
  return {
    id: f.id,
    mission,
    platform: p.platform || null,
    start: Date.parse(p.start_datetime || p.datetime),
    end_at: Date.parse(p.end_datetime || p.datetime),
    published: p.published ? Date.parse(p.published) : null,
    orbit_state: p["sat:orbit_state"] || null,
    rel_orbit: p["sat:relative_orbit"] ?? null,
    abs_orbit: p["sat:absolute_orbit"] ?? null,
    datatake: p["eopf:datatake_id"] ?? null,
    product: p["product:type"] || null,
    mode: p["sar:instrument_mode"] || null,
    cloud: p["eo:cloud_cover"] ?? null,
    tile: p["grid:code"] || null,
    thumb,
    footprint: JSON.stringify(f.geometry),
    bbox: JSON.stringify(f.bbox || bboxOf(f.geometry)),
  };
}

function publicScene(r) {
  return {
    id: r.id, mission: r.mission, platform: r.platform, start: r.start, end: r.end_at, published: r.published,
    orbit: r.orbit_state, relOrbit: r.rel_orbit, product: r.product, mode: r.mode, cloud: r.cloud, tile: r.tile,
    thumb: r.thumb, geometry: JSON.parse(r.footprint),
  };
}

const rings = (g) => (g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : []);

function contains(g, x, y) {
  return rings(g).some((poly) => {
    let inside = false;
    for (const ring of poly) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      }
    }
    return inside;
  });
}

function bboxOf(g) {
  const pts = rings(g).flat(2);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function median(a) {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return Math.round((s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) * 10) / 10;
}

/** Scales a ring about its centroid. */
function grow(ring, k) {
  const pts = ring.slice(0, -1);
  const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
  const cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  return ring.map(([x, y]) => [cx + (x - cx) * k, cy + (y - cy) * k]);
}

const round4 = (n) => Math.round(n * 1e4) / 1e4;

const fmtDate = (t) => new Date(t).toISOString().slice(0, 10);
