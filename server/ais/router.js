// AIS API for the frontend.
//   GET /ais/status               stream health
//   GET /ais/vessels              vessels heard within the active window
//   GET /ais/vessels/:mmsi        one vessel
//   GET /ais/vessels/:mmsi/track  its track (?hours=6, max = retention)
//   GET /ais/live                 server-sent events: batched position updates every 2 s

import express from "express";
import { AIS_CONFIG } from "./config.js";

export function aisRouter({ store, stream }) {
  const router = express.Router();
  const clients = new Set();

  const status = () => ({
    ...stream.status,
    vessels: store.active().length,
    activeMinutes: AIS_CONFIG.activeMinutes,
    retentionHours: AIS_CONFIG.retentionHours,
    area: "Persian Gulf, Strait of Hormuz and Gulf of Oman",
  });

  router.get("/status", (req, res) => res.json(status()));

  router.get("/vessels", (req, res) => res.json({ now: Date.now(), vessels: store.active() }));

  router.get("/vessels/:mmsi", (req, res) => {
    const v = store.get(Number(req.params.mmsi));
    v ? res.json(v) : res.status(404).json({ error: "Vessel not seen" });
  });

  router.get("/vessels/:mmsi/track", (req, res) => {
    const mmsi = Number(req.params.mmsi);
    const hours = Math.min(AIS_CONFIG.retentionHours, Math.max(0.25, Number(req.query.hours) || 6));
    res.json({ mmsi, hours, points: store.track(mmsi, hours) });
  });

  router.get("/live", (req, res) => {
    res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    res.flushHeaders();
    res.write(`event: status\ndata: ${JSON.stringify(status())}\n\n`);
    clients.add(res);
    req.on("close", () => clients.delete(res));
  });

  const tick = setInterval(() => {
    const changed = store.takeChanged();
    if (!clients.size) return;
    const msg = (changed.length ? `event: positions\ndata: ${JSON.stringify({ now: Date.now(), vessels: changed })}\n\n` : "") + `event: status\ndata: ${JSON.stringify(status())}\n\n`;
    for (const res of clients) res.write(msg);
  }, AIS_CONFIG.broadcastMs);

  return { router, close: () => (clearInterval(tick), clients.forEach((r) => r.end())) };
}
