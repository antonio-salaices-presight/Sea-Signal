// Satellite catalogue API for the frontend.
//   GET /sat/status                    sync health and scene counts
//   GET /sat/scenes?hours=72           scene footprints acquired in the window, as GeoJSON
//   GET /sat/footprints?hours=72       one footprint per pass (scenes unioned), as GeoJSON
//   GET /sat/passes?place=hormuz       passes over a named place (or ?lon=&lat=), with revisit,
//                                      latency and the next expected pass per mission
import express from "express";
import { SAT_CONFIG } from "./config.js";

export function satRouter({ catalog }) {
  const router = express.Router();

  router.get("/status", (req, res) => res.json({ ...catalog.status, counts: catalog.counts(), places: SAT_CONFIG.places }));

  router.get("/scenes", (req, res) => {
    const hours = Math.min(24 * SAT_CONFIG.keepDays, Math.max(1, Number(req.query.hours) || 72));
    const mission = req.query.mission;
    const features = catalog
      .scenes(hours)
      .filter((s) => !mission || s.mission === mission)
      .map(({ geometry, ...props }) => ({ type: "Feature", properties: props, geometry }));
    res.json({ type: "FeatureCollection", hours, features });
  });

  router.get("/footprints", (req, res) => {
    const hours = Math.min(24 * SAT_CONFIG.keepDays, Math.max(1, Number(req.query.hours) || 72));
    const features = catalog.passFootprints(hours, req.query.mission).map(({ geometry, ...props }) => ({ type: "Feature", properties: props, geometry }));
    res.json({ type: "FeatureCollection", hours, features });
  });

  router.get("/passes", (req, res) => {
    const place = SAT_CONFIG.places[req.query.place];
    const at = place ? place.at : [Number(req.query.lon), Number(req.query.lat)];
    if (!at.every(Number.isFinite)) return res.status(400).json({ error: "Give ?place= or ?lon=&lat=" });
    res.json({ place: place?.name || null, ...catalog.passesAt(at, Number(req.query.days) || undefined) });
  });

  return { router };
}
