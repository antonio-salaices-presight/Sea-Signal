// Phase 2: for each new Sentinel-1 pass over a watched area, fetch 10 m VV tiles from Copernicus,
// find vessels with CFAR, drop land and coast, keep an image chip of each, and match them with AIS
// at the image time. Results live in sentinel.db next to the catalogue.
//
// Status of a detection:
//   matched     an AIS vessel was where the radar saw something
//   dark        no AIS vessel there, and AIS was reporting enough vessels nearby to vouch for it
//   unverified  no AIS vessel there, but AIS coverage at that time was too thin to say
//   fixed       seen at the same spot on another pass: a platform, buoy or wreck, not a vessel
import polygonClipping from "polygon-clipping";
import { PNG } from "pngjs";
import { DET_CONFIG } from "./config.js";
import { configured, fetchTile } from "./copernicus.js";
import { detect, toDb } from "./cfar.js";
import { distanceM, matchTargets } from "./match.js";
import { WaterMask } from "./water.js";

const MIN = 60000;

export class Detector {
  constructor({ catalog, aisStore, log = console, onChange = () => {} }) {
    this.onChange = onChange; // called after detections change, so cases can follow
    this.catalog = catalog;
    this.ais = aisStore;
    this.log = log;
    this.db = catalog.db;
    this.water = new WaterMask();
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS det_runs (
        pass_key TEXT NOT NULL, aoi TEXT NOT NULL, platform TEXT, t INTEGER, status TEXT, tiles INTEGER,
        detections INTEGER, pu REAL, error TEXT, started INTEGER, finished INTEGER, PRIMARY KEY (pass_key, aoi)
      );
      CREATE TABLE IF NOT EXISTS detections (
        id TEXT PRIMARY KEY, pass_key TEXT NOT NULL, aoi TEXT NOT NULL, t INTEGER NOT NULL, platform TEXT,
        lon REAL NOT NULL, lat REAL NOT NULL, length_m REAL, width_m REAL, axis_deg REAL, peak_db REAL, bg_db REAL,
        pixels INTEGER, status TEXT NOT NULL, mmsi INTEGER, match_m REAL, match_how TEXT, coverage INTEGER, chip BLOB
      );
      CREATE INDEX IF NOT EXISTS detections_t ON detections (t);
    `);
    // added after the first release: the nearest AIS vessel, for cases
    const cols = this.db.prepare("PRAGMA table_info(detections)").all().map((c) => c.name);
    if (!cols.includes("near_mmsi")) this.db.exec("ALTER TABLE detections ADD COLUMN near_mmsi INTEGER; ALTER TABLE detections ADD COLUMN near_m REAL;");
    this.q = {
      run: this.db.prepare("SELECT * FROM det_runs WHERE pass_key = ? AND aoi = ?"),
      upsertRun: this.db.prepare(`INSERT OR REPLACE INTO det_runs VALUES (@pass_key, @aoi, @platform, @t, @status, @tiles, @detections, @pu, @error, @started, @finished)`),
      insertDet: this.db.prepare(`INSERT OR REPLACE INTO detections (id, pass_key, aoi, t, platform, lon, lat, length_m, width_m, axis_deg, peak_db, bg_db, pixels, status, mmsi, match_m, match_how, coverage, chip)
        VALUES (@id, @pass_key, @aoi, @t, @platform, @lon, @lat, @length_m, @width_m, @axis_deg, @peak_db, @bg_db, @pixels, @status, @mmsi, @match_m, @match_how, @coverage, @chip)`),
      deletePass: this.db.prepare("DELETE FROM detections WHERE pass_key = ? AND aoi = ?"),
      near: this.db.prepare("SELECT pass_key, t, lon, lat FROM detections WHERE pass_key != ? AND lon BETWEEN ? AND ? AND lat BETWEEN ? AND ?"),
      since: this.db.prepare("SELECT id, pass_key, aoi, t, platform, lon, lat, length_m, width_m, axis_deg, peak_db, bg_db, pixels, status, mmsi, match_m, match_how, coverage, near_mmsi, near_m FROM detections WHERE t >= ? ORDER BY t DESC"),
      ofPass: this.db.prepare("SELECT id, pass_key, t, lon, lat, status FROM detections WHERE pass_key = ? AND aoi = ?"),
      setMatch: this.db.prepare("UPDATE detections SET status = @status, mmsi = @mmsi, match_m = @match_m, match_how = @match_how, coverage = @coverage, near_mmsi = @near_mmsi, near_m = @near_m WHERE id = @id"),
      doneRuns: this.db.prepare("SELECT pass_key, aoi, t FROM det_runs WHERE status = 'done' AND t >= ?"),
      chip: this.db.prepare("SELECT chip FROM detections WHERE id = ?"),
      runs: this.db.prepare("SELECT * FROM det_runs ORDER BY t DESC LIMIT ?"),
      pu: this.db.prepare("SELECT COALESCE(SUM(pu), 0) AS pu FROM det_runs WHERE started >= ?"),
      counts: this.db.prepare("SELECT status, COUNT(*) AS n FROM detections WHERE t >= ? GROUP BY status"),
    };
    this.status = { configured: configured(), running: false, current: null, lastRunAt: null, error: configured() ? null : "CDSE_CLIENT_ID / CDSE_CLIENT_SECRET are not set" };
    this.timer = null;
  }

  start() {
    if (!configured()) {
      this.log.warn("[det] Copernicus OAuth client not set: vessel detection is off. Add CDSE_CLIENT_ID and CDSE_CLIENT_SECRET.");
      return;
    }
    const run = () => this.run().catch((e) => this.log.error("[det]", e.message));
    setTimeout(run, 20000); // let the catalogue sync first
    this.timer = setInterval(run, DET_CONFIG.intervalMinutes * MIN);
  }

  /** Sentinel-1 passes over a watched area, newest first, that have not been processed. */
  pending() {
    const out = [];
    for (const pass of this.catalog.passFootprints(DET_CONFIG.lookbackDays * 24, "S1")) {
      for (const aoi of DET_CONFIG.aois) {
        if (!intersects(pass.geometry, aoi.bbox)) continue;
        const prev = this.q.run.get(pass.key, aoi.id);
        if (prev && (prev.status === "done" || prev.status === "no-data")) continue;
        if (prev && prev.status === "running" && Date.now() - prev.started < 30 * MIN) continue;
        out.push({ pass, aoi });
      }
    }
    return out;
  }

  async run({ force } = {}) {
    if (this.status.running) return { started: false, reason: "already running" };
    this.status.running = true;
    try {
      const jobs = force ? force : this.pending().slice(0, DET_CONFIG.maxPassesPerRun);
      for (const job of jobs) await this.processPass(job.pass, job.aoi);
      this.status.lastRunAt = Date.now();
      this.status.error = null;
      return { started: true, passes: jobs.length };
    } catch (e) {
      this.status.error = e.message;
      throw e;
    } finally {
      this.status.running = false;
      this.status.current = null;
    }
  }

  async processPass(pass, aoi) {
    const started = Date.now();
    const run = { pass_key: pass.key, aoi: aoi.id, platform: pass.platform, t: pass.start, status: "running", tiles: 0, detections: 0, pu: 0, error: null, started, finished: null };
    this.q.upsertRun.run(run);
    this.status.current = { pass: pass.key, aoi: aoi.name, t: pass.start, tile: 0, tiles: 0 };
    this.log.info(`[det] ${aoi.name}: ${pass.platform} pass of ${new Date(pass.start).toISOString()}`);

    try {
      const tiles = tileGrid(aoi.bbox).filter((t) => intersects(pass.geometry, t.core));
      this.status.current.tiles = tiles.length;
      let targets = [];
      let anyData = false;
      for (const [i, tile] of tiles.entries()) {
        this.status.current.tile = i + 1;
        const { img, W, H, pu } = await fetchTile(tile.bbox, tile.W, tile.H, pass.start - 2 * MIN, (pass.end || pass.start) + 2 * MIN);
        run.pu += pu;
        run.tiles++;
        if (!anyData) anyData = img.some((v) => v > 0);
        for (const b of detect(img, W, H, DET_CONFIG.cfar)) {
          const lon = tile.bbox[0] + ((b.x + 0.5) / W) * (tile.bbox[2] - tile.bbox[0]);
          const lat = tile.bbox[3] - ((b.y + 0.5) / H) * (tile.bbox[3] - tile.bbox[1]);
          const [w, s, e, n] = tile.core;
          if (lon < w || lon >= e || lat < s || lat >= n) continue; // the neighbouring tile owns it
          const lengthM = b.lengthPx * DET_CONFIG.resolutionM;
          if (lengthM > DET_CONFIG.cfar.maxLengthM) continue;
          if (!this.water.isOpenWater(lon, lat, DET_CONFIG.coastBufferM)) continue;
          targets.push({ lon, lat, lengthM, widthM: b.widthPx * DET_CONFIG.resolutionM, axisDeg: b.axisDeg, peakDb: b.peakDb, bgDb: b.bgDb, pixels: b.pixels, chip: chipPng(img, W, H, b.x, b.y) });
        }
      }
      if (!anyData) {
        Object.assign(run, { status: "no-data", finished: Date.now() });
        this.q.upsertRun.run(run);
        return;
      }

      targets = mergeClose(targets, 60).map((t, i) => ({ ...t, id: `${pass.key}#${aoi.id}#${i + 1}` }));

      this.db.transaction(() => {
        this.q.deletePass.run(pass.key, aoi.id);
        for (const t of targets) {
          this.q.insertDet.run({
            id: t.id, pass_key: pass.key, aoi: aoi.id, t: pass.start, platform: pass.platform, lon: t.lon, lat: t.lat,
            length_m: Math.round(t.lengthM), width_m: Math.round(t.widthM), axis_deg: Math.round(t.axisDeg), peak_db: round1(t.peakDb), bg_db: round1(t.bgDb),
            pixels: t.pixels, status: "unverified", mmsi: null, match_m: null, match_how: null, coverage: 0, chip: t.chip,
          });
        }
      })();
      // a new pass can turn earlier detections into fixed structures, so every pass is re-checked
      const { matched, coverage } = this.classify(pass.key, aoi, pass.start);
      this.rematch({ notify: false });

      Object.assign(run, { status: "done", detections: targets.length, finished: Date.now() });
      this.q.upsertRun.run(run);
      this.log.info(`[det] ${aoi.name}: ${targets.length} vessels, ${matched} matched to AIS (${coverage} AIS vessels around), ${run.tiles} tiles, ${run.pu.toFixed(1)} PU, ${Math.round((Date.now() - started) / 1000)} s`);
      this.onChange();
    } catch (e) {
      Object.assign(run, { status: "failed", error: e.message, finished: Date.now() });
      this.q.upsertRun.run(run);
      throw e;
    }
  }

  /**
   * Matches a pass's stored detections with AIS at the image time and sets their status. Imagery is not
   * fetched again, so this is free: it runs after each pass and again on demand (POST /det/rematch),
   * for example once AIS is back after an outage.
   */
  classify(passKey, aoi, t) {
    // decided afresh each time: a detection is fixed only while enough other passes agree
    const all = this.q.ofPass.all(passKey, aoi.id);
    const fixed = new Set(all.filter((d) => this.isFixed(d)).map((d) => d.id));
    const targets = all.filter((d) => !fixed.has(d.id));
    const [w, s, e, n] = aoi.bbox;
    const win = DET_CONFIG.match.windowMin * MIN;
    const aisRows = this.ais.positionsAround([w - 0.2, s - 0.2, e + 0.2, n + 0.2], t - win, t + win);
    const { coverage, matches, nearest } = matchTargets(targets, aisRows, t);
    const enough = coverage >= DET_CONFIG.match.minCoverageVessels;
    this.db.transaction(() => {
      for (const id of fixed) this.q.setMatch.run({ id, status: "fixed", mmsi: null, match_m: null, match_how: null, coverage, near_mmsi: null, near_m: null });
      for (const d of targets) {
        const m = matches.get(d.id);
        const near = nearest.get(d.id);
        this.q.setMatch.run({
          id: d.id, status: m ? "matched" : enough ? "dark" : "unverified", mmsi: m?.mmsi ?? null, match_m: m?.distanceM ?? null, match_how: m?.how ?? null,
          coverage, near_mmsi: near?.mmsi ?? null, near_m: near?.distanceM ?? null,
        });
      }
    })();
    return { matched: matches.size, coverage };
  }

  /** Re-runs AIS matching and the fixed-structure check on every processed pass in the lookback window. */
  rematch({ notify = true } = {}) {
    const out = [];
    for (const r of this.q.doneRuns.all(Date.now() - DET_CONFIG.lookbackDays * 24 * 3600000)) {
      const aoi = DET_CONFIG.aois.find((a) => a.id === r.aoi);
      if (aoi) out.push({ pass: r.pass_key, aoi: aoi.id, ...this.classify(r.pass_key, aoi, r.t) });
    }
    if (notify) this.onChange();
    return out;
  }

  /** Seen at this spot on enough other passes, over enough days, to be a structure rather than a ship. */
  isFixed(d) {
    const { radiusM, minPasses, minSpanDays } = DET_CONFIG.fixed;
    const dLat = radiusM / 110574;
    const dLon = radiusM / (111320 * Math.cos((d.lat * Math.PI) / 180));
    const near = this.q.near.all(d.pass_key, d.lon - dLon, d.lon + dLon, d.lat - dLat, d.lat + dLat).filter((o) => distanceM([d.lon, d.lat], [o.lon, o.lat]) <= radiusM);
    const passes = new Set([d.pass_key, ...near.map((o) => o.pass_key)]);
    const times = [d.t, ...near.map((o) => o.t)];
    return passes.size >= minPasses && (Math.max(...times) - Math.min(...times)) / (24 * 3600000) >= minSpanDays;
  }

  detections(hours) {
    return this.q.since.all(Date.now() - hours * 3600000).map((d) => {
      const v = d.mmsi ? this.ais.get(d.mmsi) : null;
      return { ...d, vessel: v ? { name: v.name, cat: v.cat, sog: v.sog } : null };
    });
  }

  /** One detection with its chip-less row, for building a case. */
  detection(id) {
    return this.db.prepare("SELECT id, pass_key, aoi, t, platform, lon, lat, length_m, width_m, peak_db, bg_db, pixels, status, mmsi, match_m, coverage, near_mmsi, near_m FROM detections WHERE id = ?").get(id);
  }

  /** Dark detections since `since`, oldest first. */
  darkSince(since) {
    return this.db.prepare("SELECT id FROM detections WHERE status = 'dark' AND t >= ? ORDER BY t").all(since).map((r) => r.id);
  }

  chip(id) {
    return this.q.chip.get(id)?.chip || null;
  }

  summary(hours = 72) {
    return {
      ...this.status,
      aois: DET_CONFIG.aois,
      counts: Object.fromEntries(this.q.counts.all(Date.now() - hours * 3600000).map((r) => [r.status, r.n])),
      countsHours: hours,
      puLast30Days: Math.round(this.q.pu.get(Date.now() - 30 * 24 * 3600000).pu),
      runs: this.q.runs.all(10).map(({ error, ...r }) => ({ ...r, error: error || null })),
      pending: this.pending().length,
    };
  }

  close() {
    clearInterval(this.timer);
    this.water.close();
  }
}

/** Tiles of tileDeg over a bbox. Each requests its core plus an overlap margin, at resolutionM. */
function tileGrid([w, s, e, n]) {
  const { tileDeg, resolutionM, overlapPx } = DET_CONFIG;
  const tiles = [];
  for (let y = s; y < n - 1e-9; y += tileDeg) {
    for (let x = w; x < e - 1e-9; x += tileDeg) {
      const core = [x, y, Math.min(x + tileDeg, e), Math.min(y + tileDeg, n)];
      const midLat = (core[1] + core[3]) / 2;
      const dLon = resolutionM / (111320 * Math.cos((midLat * Math.PI) / 180));
      const dLat = resolutionM / 110574;
      const bbox = [core[0] - overlapPx * dLon, core[1] - overlapPx * dLat, core[2] + overlapPx * dLon, core[3] + overlapPx * dLat];
      tiles.push({ core, bbox, W: Math.round((bbox[2] - bbox[0]) / dLon), H: Math.round((bbox[3] - bbox[1]) / dLat) });
    }
  }
  return tiles;
}

function intersects(geometry, [w, s, e, n]) {
  const rect = [[[w, s], [e, s], [e, n], [w, n], [w, s]]];
  const polys = geometry.type === "Polygon" ? [geometry.coordinates] : geometry.coordinates;
  try {
    return polys.some((p) => polygonClipping.intersection(rect, p).length > 0);
  } catch {
    return true;
  }
}

/** One vessel can come out as two blobs (bright bow and stern). Keep the brighter, sum the rest. */
function mergeClose(targets, radiusM) {
  const sorted = [...targets].sort((a, b) => b.peakDb - a.peakDb);
  const out = [];
  for (const t of sorted) {
    const host = out.find((o) => distanceM([o.lon, o.lat], [t.lon, t.lat]) <= radiusM);
    if (host) {
      host.pixels += t.pixels;
      host.lengthM = Math.max(host.lengthM, t.lengthM, distanceM([host.lon, host.lat], [t.lon, t.lat]) + Math.min(host.lengthM, t.lengthM));
    } else out.push({ ...t });
  }
  return out;
}

/** Grey PNG of the radar around a target: dB -25..+10 mapped to black..white, no data black. */
function chipPng(img, W, H, cx, cy) {
  const size = DET_CONFIG.chipPx;
  const png = new PNG({ width: size, height: size });
  const x0 = Math.round(cx) - size / 2;
  const y0 = Math.round(cy) - size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sx = x0 + x;
      const sy = y0 + y;
      const v = sx >= 0 && sy >= 0 && sx < W && sy < H ? img[sy * W + sx] : 0;
      const g = v ? Math.max(0, Math.min(255, Math.round(((toDb(v) + 25) / 35) * 255))) : 0;
      const i = (y * size + x) * 4;
      png.data[i] = png.data[i + 1] = png.data[i + 2] = g;
      png.data[i + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}

const round1 = (n) => Math.round(n * 10) / 10;
