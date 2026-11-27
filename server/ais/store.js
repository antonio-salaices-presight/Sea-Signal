// Vessel state and tracks. The latest state of every vessel lives in memory; static data and
// track points go to SQLite so tracks survive a restart. Writes are batched into one transaction
// per second, and track points are thinned (AIS_TRACK_INTERVAL_SEC) so a busy Gulf stays small.

import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { AIS_CONFIG } from "./config.js";
import { shipCategory } from "./parse.js";

const angleDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

export class AisStore {
  constructor(file = AIS_CONFIG.dbPath) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new Database(file);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("synchronous = NORMAL");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS vessels (
        mmsi INTEGER PRIMARY KEY, name TEXT, callsign TEXT, imo INTEGER, type INTEGER,
        destination TEXT, length REAL, beam REAL, draught REAL, updated INTEGER
      );
      CREATE TABLE IF NOT EXISTS positions (
        mmsi INTEGER NOT NULL, ts INTEGER NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL,
        sog REAL, cog REAL, heading REAL, nav INTEGER, cls TEXT
      );
      CREATE INDEX IF NOT EXISTS positions_mmsi_ts ON positions (mmsi, ts);
      CREATE INDEX IF NOT EXISTS positions_ts ON positions (ts);
    `);
    this.q = {
      upsertStatic: this.db.prepare(`
        INSERT INTO vessels (mmsi, name, callsign, imo, type, destination, length, beam, draught, updated)
        VALUES (@mmsi, @name, @callsign, @imo, @type, @destination, @length, @beam, @draught, @updated)
        ON CONFLICT(mmsi) DO UPDATE SET
          name = COALESCE(excluded.name, name), callsign = COALESCE(excluded.callsign, callsign),
          imo = COALESCE(excluded.imo, imo), type = COALESCE(excluded.type, type),
          destination = COALESCE(excluded.destination, destination), length = COALESCE(excluded.length, length),
          beam = COALESCE(excluded.beam, beam), draught = COALESCE(excluded.draught, draught), updated = excluded.updated`),
      insertPos: this.db.prepare("INSERT INTO positions (mmsi, ts, lat, lon, sog, cog, heading, nav, cls) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"),
      track: this.db.prepare("SELECT lon, lat, ts, sog, cog FROM positions WHERE mmsi = ? AND ts >= ? ORDER BY ts"),
      around: this.db.prepare("SELECT mmsi, ts, lat, lon, sog, cog FROM positions WHERE ts BETWEEN ? AND ? AND lon BETWEEN ? AND ? AND lat BETWEEN ? AND ?"),
      prune: this.db.prepare("DELETE FROM positions WHERE ts < ?"),
      loadStatic: this.db.prepare("SELECT * FROM vessels"),
      loadLatest: this.db.prepare(`
        SELECT p.* FROM positions p
        JOIN (SELECT mmsi, MAX(ts) AS ts FROM positions WHERE ts >= ? GROUP BY mmsi) l ON l.mmsi = p.mmsi AND l.ts = p.ts`),
    };

    this.vessels = new Map(); // mmsi -> latest state
    this.changed = new Set(); // mmsi changed since the last broadcast
    this.lastStored = new Map(); // mmsi -> { ts, cog } of the last track point written
    this.pendingPos = [];
    this.pendingStatic = new Map();
    this.hydrate();

    this.flushTimer = setInterval(() => this.flush(), 1000);
    this.pruneTimer = setInterval(() => this.prune(), 10 * 60000);
    this.prune();
  }

  /** Restores recent state after a restart so the map is not empty while the stream warms up. */
  hydrate() {
    for (const s of this.q.loadStatic.all()) this.vessels.set(s.mmsi, { mmsi: s.mmsi, ...staticFields(s) });
    const since = Date.now() - AIS_CONFIG.activeMinutes * 60000;
    for (const p of this.q.loadLatest.all(since)) {
      const v = this.vessels.get(p.mmsi) || { mmsi: p.mmsi };
      Object.assign(v, { lat: p.lat, lon: p.lon, sog: p.sog, cog: p.cog, heading: p.heading, nav: p.nav, cls: p.cls, ts: p.ts });
      this.vessels.set(p.mmsi, v);
      this.lastStored.set(p.mmsi, { ts: p.ts, cog: p.cog });
    }
  }

  addPosition(p) {
    const v = this.vessels.get(p.mmsi) || { mmsi: p.mmsi };
    if (!v.name && p.name) v.name = p.name;
    Object.assign(v, { lat: p.lat, lon: p.lon, sog: p.sog, cog: p.cog, heading: p.heading, nav: p.nav ?? v.nav ?? null, cls: p.cls, ts: p.ts });
    this.vessels.set(p.mmsi, v);
    this.changed.add(p.mmsi);

    const last = this.lastStored.get(p.mmsi);
    const turned = last && p.cog != null && last.cog != null && angleDiff(p.cog, last.cog) >= AIS_CONFIG.trackTurnDeg;
    if (!last || p.ts - last.ts >= AIS_CONFIG.trackIntervalSec * 1000 || turned) {
      this.pendingPos.push([p.mmsi, p.ts, p.lat, p.lon, p.sog, p.cog, p.heading, p.nav, p.cls]);
      this.lastStored.set(p.mmsi, { ts: p.ts, cog: p.cog });
    }
  }

  addStatic(s) {
    const v = this.vessels.get(s.mmsi) || { mmsi: s.mmsi };
    for (const [k, val] of Object.entries(staticFields(s))) if (val != null) v[k] = val;
    this.vessels.set(s.mmsi, v);
    this.changed.add(s.mmsi);
    const prev = this.pendingStatic.get(s.mmsi) || {};
    this.pendingStatic.set(s.mmsi, { ...prev, ...Object.fromEntries(Object.entries(s).filter(([, val]) => val != null)) });
  }

  flush() {
    if (!this.pendingPos.length && !this.pendingStatic.size) return;
    const pos = this.pendingPos;
    const stat = [...this.pendingStatic.values()];
    this.pendingPos = [];
    this.pendingStatic.clear();
    const now = Date.now();
    this.db.transaction(() => {
      for (const r of pos) this.q.insertPos.run(...r);
      for (const s of stat) {
        this.q.upsertStatic.run({ mmsi: s.mmsi, name: s.name ?? null, callsign: s.callsign ?? null, imo: s.imo ?? null, type: s.type ?? null, destination: s.destination ?? null, length: s.length ?? null, beam: s.beam ?? null, draught: s.draught ?? null, updated: now });
      }
    })();
  }

  prune() {
    const cutoff = Date.now() - AIS_CONFIG.retentionHours * 3600000;
    this.q.prune.run(cutoff);
    // static-only entries (no position yet) stay: their position often arrives after the name
    for (const [mmsi, v] of this.vessels) if (v.ts && v.ts < cutoff) (this.vessels.delete(mmsi), this.lastStored.delete(mmsi));
  }

  /** Vessels with a position heard within the active window. */
  active(now = Date.now()) {
    const since = now - AIS_CONFIG.activeMinutes * 60000;
    const out = [];
    for (const v of this.vessels.values()) if (v.ts >= since && v.lat != null) out.push(toJSON(v));
    return out;
  }

  get(mmsi) {
    const v = this.vessels.get(mmsi);
    return v ? toJSON(v) : null;
  }

  track(mmsi, hours) {
    return this.q.track.all(mmsi, Date.now() - hours * 3600000).map((r) => [r.lon, r.lat, r.ts, r.sog, r.cog]);
  }

  /** AIS reports inside [w, s, e, n] between t0 and t1, for matching radar detections. */
  positionsAround([w, s, e, n], t0, t1) {
    this.flush();
    return this.q.around.all(t0, t1, w, e, s, n);
  }

  /** Vessels changed since the last call, for the live broadcast. */
  takeChanged() {
    const out = [];
    for (const mmsi of this.changed) {
      const v = this.vessels.get(mmsi);
      if (v?.lat != null) out.push(toJSON(v));
    }
    this.changed.clear();
    return out;
  }

  close() {
    clearInterval(this.flushTimer);
    clearInterval(this.pruneTimer);
    this.flush();
    this.db.close();
  }
}

function staticFields(s) {
  return { name: s.name ?? null, callsign: s.callsign ?? null, imo: s.imo ?? null, type: s.type ?? null, destination: s.destination ?? null, length: s.length ?? null, beam: s.beam ?? null, draught: s.draught ?? null };
}

/** Compact public shape. Keys are short because thousands of these go to the browser. */
function toJSON(v) {
  return {
    mmsi: v.mmsi,
    name: v.name ?? null,
    cat: shipCategory(v.type),
    type: v.type ?? null,
    lat: round(v.lat, 5),
    lon: round(v.lon, 5),
    sog: round(v.sog, 1),
    cog: round(v.cog, 1),
    hdg: v.heading ?? null,
    nav: v.nav ?? null,
    cls: v.cls ?? null,
    ts: v.ts ?? null,
    dest: v.destination ?? null,
    len: v.length ?? null,
    beam: v.beam ?? null,
    call: v.callsign ?? null,
    imo: v.imo ?? null,
  };
}

const round = (n, d) => (n == null ? null : Math.round(n * 10 ** d) / 10 ** d);
