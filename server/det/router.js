// Vessel detection API.
//   GET  /det/status                 configuration, last runs, counts, processing units spent
//   GET  /det/detections?hours=72    detections as GeoJSON points
//   GET  /det/chip/:id.png           the radar chip around one detection
//   POST /det/run                    process pending passes now (runs in the background)
//   POST /det/rematch                re-match stored detections with AIS (no imagery, no cost)
import express from "express";

export function detRouter({ detector }) {
  const router = express.Router();

  router.get("/status", (req, res) => res.json(detector.summary(Number(req.query.hours) || 72)));

  router.get("/detections", (req, res) => {
    const hours = Math.min(24 * 30, Math.max(1, Number(req.query.hours) || 72));
    const features = detector.detections(hours).map(({ lon, lat, ...p }) => ({ type: "Feature", properties: { ...p, vessel: p.vessel ? JSON.stringify(p.vessel) : null }, geometry: { type: "Point", coordinates: [lon, lat] } }));
    res.json({ type: "FeatureCollection", hours, features });
  });

  router.get("/chip/:id.png", (req, res) => {
    const png = detector.chip(req.params.id);
    if (!png) return res.status(404).end();
    res.set({ "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" });
    res.end(png);
  });

  router.post("/run", (req, res) => {
    if (detector.status.running) return res.status(409).json({ error: "Already running", current: detector.status.current });
    detector.run().catch(() => {});
    res.status(202).json({ started: true, pending: detector.pending().length });
  });

  router.post("/rematch", (req, res) => res.json({ passes: detector.rematch() }));

  return { router };
}
