// Real cases from radar: every "dark" detection (a vessel seen by Sentinel-1 with no AIS, while AIS was
// reporting enough vessels nearby) opens a case for an analyst. Case content is built from the
// detection, so it always shows the measured facts; only the analyst's state is stored here.
// A case closes itself when its detection stops being dark: re-matched with AIS after a late feed, or
// seen at the same spot on another pass (a fixed structure).
import { DET_CONFIG } from "../det/config.js";

const DAY = 864e5;
const ACTIONS = ["optical", "silent", "patrol", "nextpass"];

export class CaseStore {
  constructor({ db, detector, catalog, aisStore, log = console }) {
    this.db = db;
    this.detector = detector;
    this.catalog = catalog;
    this.ais = aisStore;
    this.log = log;
    db.exec(`
      CREATE TABLE IF NOT EXISTS cases (
        id TEXT PRIMARY KEY, seq INTEGER UNIQUE NOT NULL, detection_id TEXT UNIQUE NOT NULL, created INTEGER NOT NULL,
        status TEXT NOT NULL, action_state TEXT NOT NULL, updated INTEGER, closed_reason TEXT
      );
    `);
    this.q = {
      byDetection: db.prepare("SELECT * FROM cases WHERE detection_id = ?"),
      maxSeq: db.prepare("SELECT COALESCE(MAX(seq), 0) AS n FROM cases"),
      insert: db.prepare("INSERT INTO cases VALUES (@id, @seq, @detection_id, @created, @status, @action_state, @updated, @closed_reason)"),
      open: db.prepare("SELECT * FROM cases WHERE status != 'closed'"),
      since: db.prepare("SELECT * FROM cases WHERE created >= ? ORDER BY seq DESC"),
      get: db.prepare("SELECT * FROM cases WHERE id = ?"),
      update: db.prepare("UPDATE cases SET status = @status, action_state = @action_state, updated = @updated, closed_reason = @closed_reason WHERE id = @id"),
    };
  }

  /** Opens cases for new dark detections and closes those whose detection is no longer dark. */
  sync() {
    let opened = 0;
    let closed = 0;
    this.db.transaction(() => {
      let seq = this.q.maxSeq.get().n;
      for (const detId of this.detector.darkSince(Date.now() - DET_CONFIG.lookbackDays * DAY)) {
        if (this.q.byDetection.get(detId)) continue;
        seq++;
        this.q.insert.run({
          id: "R-" + String(seq).padStart(4, "0"), seq, detection_id: detId, created: Date.now(), status: "new",
          action_state: JSON.stringify(Object.fromEntries(ACTIONS.map((a) => [a, "proposed"]))), updated: null, closed_reason: null,
        });
        opened++;
      }
      for (const c of this.q.open.all()) {
        const d = this.detector.detection(c.detection_id);
        if (d && d.status !== "dark") {
          const reason = d.status === "matched" ? "Matched to an AIS vessel on re-check" : d.status === "fixed" ? "Seen at the same spot on another pass: a fixed structure" : "AIS coverage at the image time is now too thin to call it dark";
          this.q.update.run({ id: c.id, status: "closed", action_state: c.action_state, updated: Date.now(), closed_reason: reason });
          closed++;
        }
      }
    })();
    if (opened || closed) this.log.info(`[cases] ${opened} opened, ${closed} closed automatically`);
    return { opened, closed };
  }

  list(days = 30) {
    return this.q.since.all(Date.now() - days * DAY).map((row) => this.build(row)).filter(Boolean);
  }

  update(id, { status, actionState }) {
    const row = this.q.get.get(id);
    if (!row) return null;
    const next = {
      id,
      status: ["new", "reviewing", "escalated", "closed"].includes(status) ? status : row.status,
      action_state: JSON.stringify({ ...JSON.parse(row.action_state), ...(actionState || {}) }),
      updated: Date.now(),
      closed_reason: status === "closed" && row.status !== "closed" ? "Closed by an analyst" : status && status !== "closed" ? null : row.closed_reason,
    };
    this.q.update.run(next);
    return this.build(this.q.get.get(id));
  }

  /** The case in the shape the app's queue and detail already use. */
  build(row) {
    const d = this.detector.detection(row.detection_id);
    if (!d) return null;
    const near = d.near_mmsi ? this.ais.get(d.near_mmsi) : null;
    const nearText = d.near_m != null ? `${km(d.near_m)} away${near?.name ? ` (${near.name})` : ` (MMSI ${d.near_mmsi})`}` : "None in the area";
    const priority = d.length_m >= 100 ? "high" : d.length_m >= 30 ? "medium" : "low";
    const contrast = d.peak_db - d.bg_db;
    // Explainable score: brighter than the sea, more AIS vessels vouching for the area, and no AIS
    // vessel anywhere close all make "a vessel without AIS" more likely.
    const confidence = Math.round(clamp(30 + (contrast - 15) * 1.5 + Math.min(d.coverage, 20) * 1.5 + (d.near_m == null || d.near_m > 5000 ? 10 : 0), 25, 95));
    let next = null;
    try {
      next = this.catalog.passesAt([d.lon, d.lat]).summary.S1.nextExpected;
    } catch {}
    const when = gst(d.t);
    const sat = "Sentinel-" + (d.platform || "").split("-")[1]?.toUpperCase();
    const size = d.length_m ? `~${d.length_m} m` : "small";

    return {
      id: row.id,
      source: "radar",
      title: `${cap(size)} vessel seen by radar with no AIS`,
      priority,
      detector: "Sentinel-1 radar detection with no AIS match",
      confidence,
      duration: null,
      status: row.status,
      closedReason: row.closed_reason,
      actionState: JSON.parse(row.action_state),
      detectionId: d.id,
      chip: `/api/det/chip/${encodeURIComponent(d.id)}.png`,
      t: d.t,
      facts: [
        ["Radar image", `${when}, ${sat}`],
        ["Estimated length", d.length_m ? `~${d.length_m} m` : "Under 20 m"],
        ["Nearest AIS vessel then", nearText],
        ["AIS vessels reporting nearby", String(d.coverage)],
        ["Position", `${d.lat.toFixed(4)}° N, ${d.lon.toFixed(4)}° E`],
        ["Brightness", `${d.peak_db} dB over sea at ${d.bg_db} dB`],
      ],
      innocent: [
        d.length_m && d.length_m < 45 ? "Small craft that is not required to carry AIS" : "AIS switched off or broken without intent",
        "Its AIS was received by a station our feed does not include",
        "A radar artefact: a breaking wave, rain cell or the echo of a nearby bright ship",
      ],
      evidence: [
        `Radar chip, 640 m across (${sat}, ${when})`,
        `${sat} pass of ${when}, scene from the Copernicus Data Space`,
        `AIS reports around the image time: ${d.coverage} vessels`,
        "Detector: CFAR on 10 m VV, land and 300 m coast masked",
      ],
      actions: [
        { id: "optical", title: "Check the next clear Sentinel-2 image of this spot", why: "Confirms a vessel and shows its type and wake, if the sky is clear." },
        { id: "silent", title: "Look for AIS vessels that went silent nearby before the image", why: "A vessel that stopped transmitting is the likeliest match." },
        ...(priority !== "low" ? [{ id: "patrol", title: "Ask the nearest patrol or coast guard to verify", why: `A ${size} vessel without AIS is worth a look on site.` }] : []),
        { id: "nextpass", title: next ? `Watch the next Sentinel-1 pass, expected ${gst(next.at)}` : "Watch the next Sentinel-1 pass over this spot", why: "A second sighting nearby shows where it is heading." },
      ],
      geom: { kind: "dark", det: [d.lon, d.lat], marker: [d.lon, d.lat] },
      track: [],
    };
  }
}

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const km = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`);

function gst(t) {
  const d = new Date(t);
  const day = d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Dubai" });
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Dubai" });
  return `${day}, ${time} GST`;
}
