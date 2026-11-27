// SeaSignal's own sources and layers over the base map: lanes, zones, AIS coverage, live AIS vessels,
// demo vessels, case geometry and the track replay. Like map-track.component in 3d-map, sources are declared
// once and their data is replaced with setData.

import { INBOUND, OUTBOUND, ZONES, COVERAGE_EDGE, VESSELS } from "../data.js";
import { circleRing, collection, line, point, polygon } from "./geo.js";

export const SRC = {
  lanes: "ss-lanes",
  zones: "ss-zones",
  coverage: "ss-coverage",
  vessels: "ss-vessels",
  cases: "ss-cases",
  trackFull: "ss-track-full",
  trackActive: "ss-track-active",
  trackPoints: "ss-track-points",
  ais: "ss-ais",
  aisTrack: "ss-ais-track",
  sat: "ss-sat",
  det: "ss-det",
};

export const AIS_ICON = "ss-vessel-arrow";

const byPriority = (c) => ["match", ["get", "priority"], "high", c.hi, "medium", c.md, c.lo];
const role = (r) => ["==", ["get", "role"], r];
const selWidth = (on, off) => ["case", ["get", "selected"], on, off];
const LABEL = { "text-font": ["Open Sans Regular"], "text-size": 12, "text-letter-spacing": 0.04 };

/** Layer ids grouped by the toggle that shows or hides them. */
export const TOGGLES = {
  lanes: ["ss-lane", "ss-lane-label"],
  zones: ["ss-zone-fill", "ss-zone-line", "ss-zone-label"],
  ais: ["ss-coverage", "ss-coverage-label", "ss-vessel", "ss-ais-still", "ss-ais-moving", "ss-ais-selected", "ss-ais-track", "ss-case-track", "ss-case-lastais"],
  radar: ["ss-case-radar-fill", "ss-case-radar-line", "ss-det"],
  sat: ["ss-sat-fill", "ss-sat-line-s2", "ss-sat-line-s1"],
};

/** Footprint layers, so clicks on them can be told from clicks on vessels and pins. */
export const SAT_LAYERS = ["ss-sat-fill"];
export const DET_LAYERS = ["ss-det"];

const byMission = (c) => ["match", ["get", "mission"], "S1", c.s1, c.s2];
const satHover = ["boolean", ["feature-state", "hover"], false];
const satWidth = ["case", satHover, 2.5, ["get", "latest"], 2, 1];
const satOpacity = ["case", satHover, 1, ["get", "latest"], 0.9, 0.3];

export const OVERLAY_LAYERS = [
  // Sentinel passes sit lowest: they are context, everything else is drawn over them. Only the latest
  // pass of each mission is filled; older ones are a faint outline until hovered. The latest pass is
  // named in the map's status pill rather than on the map, where its centre is often off screen.
  {
    id: "ss-sat-fill", type: "fill", source: SRC.sat,
    paint: (c) => ({
      "fill-color": byMission(c),
      "fill-opacity": ["case", ["boolean", ["feature-state", "hover"], false], 0.16, ["get", "latest"], ["match", ["get", "mission"], "S1", 0.09, 0.06], 0.001],
    }),
  },
  { id: "ss-sat-line-s2", type: "line", source: SRC.sat, filter: ["==", ["get", "mission"], "S2"], layout: { "line-join": "round" }, paint: (c) => ({ "line-color": c.s2, "line-width": satWidth, "line-opacity": satOpacity, "line-dasharray": [3, 2] }) },
  { id: "ss-sat-line-s1", type: "line", source: SRC.sat, filter: ["==", ["get", "mission"], "S1"], layout: { "line-join": "round" }, paint: (c) => ({ "line-color": c.s1, "line-width": satWidth, "line-opacity": satOpacity }) },

  // radar detections (Sentinel-1). Only "dark" uses an alert colour; unverified is neutral ink, because
  // without AIS coverage nothing is known either way. Matched is a hollow ring, fixed is faint.
  {
    id: "ss-det", type: "circle", source: SRC.det,
    paint: (c) => ({
      "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, ["case", ["==", ["get", "status"], "fixed"], 2, 3.5], 11, ["interpolate", ["linear"], ["coalesce", ["get", "length_m"], 40], 20, 6, 150, 10]],
      "circle-color": ["match", ["get", "status"], "dark", c.restricted, "unverified", c.lane, "matched", "rgba(0,0,0,0)", c.edge],
      "circle-opacity": ["match", ["get", "status"], "fixed", 0.5, "unverified", 0.75, 0.9],
      "circle-stroke-color": ["match", ["get", "status"], "dark", c.halo, "unverified", c.halo, "matched", c.vessel, c.halo],
      "circle-stroke-width": ["match", ["get", "status"], "matched", 2, 1.2],
    }),
  },
  { id: "ss-zone-fill", type: "fill", source: SRC.zones, paint: (c) => ({ "fill-color": ["match", ["get", "kind"], "restricted", c.restricted, c.zone], "fill-opacity": 0.1 }) },
  { id: "ss-zone-line", type: "line", source: SRC.zones, paint: (c) => ({ "line-color": ["match", ["get", "kind"], "restricted", c.restricted, c.zone], "line-width": 1.5, "line-dasharray": [3, 2] }) },
  { id: "ss-zone-label", type: "symbol", source: SRC.zones, layout: { ...LABEL, "text-field": ["get", "name"] }, paint: (c) => ({ "text-color": c.labelStrong, "text-halo-color": c.sea, "text-halo-width": 1.2 }) },

  { id: "ss-lane", type: "line", source: SRC.lanes, layout: { "line-join": "round" }, paint: (c) => ({ "line-color": c.lane, "line-width": 2, "line-dasharray": [4, 3], "line-opacity": 0.6 }) },
  { id: "ss-lane-label", type: "symbol", source: SRC.lanes, layout: { ...LABEL, "text-field": ["get", "name"], "symbol-placement": "line", "symbol-spacing": 400, "text-offset": [0, -0.9] }, paint: (c) => ({ "text-color": c.label, "text-halo-color": c.sea, "text-halo-width": 1.2 }) },

  { id: "ss-coverage", type: "line", source: SRC.coverage, paint: (c) => ({ "line-color": c.edge, "line-width": 1.5, "line-dasharray": [1, 3] }) },
  { id: "ss-coverage-label", type: "symbol", source: SRC.coverage, layout: { ...LABEL, "text-field": "Coastal AIS coverage ends", "symbol-placement": "line-center", "text-offset": [0, -0.9] }, paint: (c) => ({ "text-color": c.label, "text-halo-color": c.sea, "text-halo-width": 1.2 }) },

  // 2D vessels; in 3D mode the Three.js models take over (see vessels3d.js)
  { id: "ss-vessel", type: "circle", source: SRC.vessels, paint: (c) => ({ "circle-color": c.vessel, "circle-radius": ["interpolate", ["linear"], ["zoom"], 7, 3, 12, 6], "circle-stroke-color": c.sea, "circle-stroke-width": 1.5 }) },

  // live AIS: stopped vessels are dots, moving ones an arrow turned to their heading (or course)
  { id: "ss-ais-track", type: "line", source: SRC.aisTrack, layout: { "line-join": "round", "line-cap": "round" }, paint: (c) => ({ "line-color": c.live, "line-width": 2.5, "line-opacity": 0.9 }) },
  { id: "ss-ais-still", type: "circle", source: SRC.ais, filter: ["!", ["get", "moving"]], paint: (c) => ({ "circle-color": c.vessel, "circle-opacity": 0.75, "circle-radius": ["interpolate", ["linear"], ["zoom"], 4, 1.2, 8, 2.5, 12, 4.5], "circle-stroke-color": c.sea, "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 6, 0, 9, 1] }) },
  {
    id: "ss-ais-moving", type: "symbol", source: SRC.ais, filter: ["get", "moving"],
    layout: { "icon-image": AIS_ICON, "icon-rotate": ["get", "course"], "icon-rotation-alignment": "map", "icon-pitch-alignment": "map", "icon-allow-overlap": true, "icon-ignore-placement": true, "icon-size": ["interpolate", ["linear"], ["zoom"], 4, 0.3, 8, 0.5, 12, 0.8] },
    paint: (c) => ({ "icon-color": c.vessel, "icon-halo-color": c.sea, "icon-halo-width": 1 }),
  },
  { id: "ss-ais-selected", type: "circle", source: SRC.ais, filter: ["==", ["get", "mmsi"], -1], paint: (c) => ({ "circle-color": "rgba(0,0,0,0)", "circle-radius": 11, "circle-stroke-color": c.live, "circle-stroke-width": 2.5 }) },

  { id: "ss-case-radar-fill", type: "fill", source: SRC.cases, filter: ["in", ["get", "role"], ["literal", ["radar", "ring"]]], paint: (c) => ({ "fill-color": byPriority(c), "fill-opacity": ["case", role("radar"), 0.2, 0.06] }) },
  { id: "ss-case-radar-line", type: "line", source: SRC.cases, filter: ["in", ["get", "role"], ["literal", ["radar", "ring"]]], paint: (c) => ({ "line-color": byPriority(c), "line-width": selWidth(3, 2), "line-dasharray": [2, 1.5] }) },
  { id: "ss-case-track", type: "line", source: SRC.cases, filter: role("track"), layout: { "line-join": "round", "line-cap": "round" }, paint: (c) => ({ "line-color": c.vessel, "line-width": selWidth(3, 2), "line-opacity": 0.85 }) },
  { id: "ss-case-gap", type: "line", source: SRC.cases, filter: role("gapline"), paint: (c) => ({ "line-color": byPriority(c), "line-width": 2, "line-dasharray": [2, 2] }) },
  { id: "ss-case-lastais", type: "circle", source: SRC.cases, filter: role("lastais"), paint: (c) => ({ "circle-color": c.sea, "circle-radius": selWidth(7, 6), "circle-stroke-color": c.vessel, "circle-stroke-width": 2.5 }) },
  { id: "ss-case-attn", type: "circle", source: SRC.cases, filter: role("attn"), paint: (c) => ({ "circle-color": byPriority(c), "circle-radius": 5, "circle-stroke-color": c.sea, "circle-stroke-width": 1.5 }) },

  // track replay: the planned route, the line that grows, and the reported points with their times
  { id: "ss-track-full", type: "line", source: SRC.trackFull, layout: { "line-join": "round", "line-cap": "round" }, paint: (c) => ({ "line-color": c.vessel, "line-width": 2, "line-opacity": 0.35, "line-dasharray": [1, 2] }) },
  { id: "ss-track-active", type: "line", source: SRC.trackActive, layout: { "line-join": "round", "line-cap": "round" }, paint: (c) => ({ "line-color": c.live, "line-width": 4 }) },
  { id: "ss-track-point", type: "circle", source: SRC.trackPoints, paint: (c) => ({ "circle-color": ["case", ["get", "reached"], c.live, c.sea], "circle-radius": 5, "circle-stroke-color": c.live, "circle-stroke-width": 2 }) },
  { id: "ss-track-time", type: "symbol", source: SRC.trackPoints, layout: { ...LABEL, "text-field": ["get", "time"], "text-anchor": "left", "text-offset": [0.9, 0], "text-allow-overlap": false }, paint: (c) => ({ "text-color": c.labelStrong, "text-halo-color": c.sea, "text-halo-width": 1.5 }) },
];

export function addSources(map) {
  const empty = collection();
  // footprints get generated ids so hover can use feature-state
  for (const id of Object.values(SRC)) if (!map.getSource(id)) map.addSource(id, { type: "geojson", data: empty, ...(id === SRC.sat ? { generateId: true } : {}) });
  setData(map, SRC.lanes, collection([line(OUTBOUND, { name: "Outbound lane" }), line(INBOUND, { name: "Inbound lane" })]));
  setData(map, SRC.zones, collection(ZONES.map((z) => polygon(z.ring, { name: z.name, kind: z.kind }))));
  setData(map, SRC.coverage, collection([line(COVERAGE_EDGE)]));
  setData(map, SRC.vessels, demoVesselFeatures(true));
}

export function setData(map, id, data) {
  map.getSource(id)?.setData(data);
}

/** Case geometry as features with a role, the case priority and whether it is selected. */
export function caseFeatures(cases, selectedId) {
  const out = [];
  for (const c of cases) {
    const g = c.geom;
    const p = { priority: c.priority, selected: c.id === selectedId, caseId: c.id };
    const trackLine = (c.track || []).filter((t, i) => i < c.track.length - (g.kind === "gap" || g.kind === "mismatch" ? 1 : 0)).map((t) => t.at);
    if (trackLine.length > 1) out.push(line(trackLine, { ...p, role: "track" }));
    if (g.kind === "gap") {
      out.push(line([g.last, g.det], { ...p, role: "gapline" }), point(g.last, { ...p, role: "lastais" }), polygon(circleRing(g.det, 1500), { ...p, role: "radar" }));
    } else if (g.kind === "pair") {
      const mid = [(g.a[0] + g.b[0]) / 2, (g.a[1] + g.b[1]) / 2];
      out.push(polygon(circleRing(mid, 2500), { ...p, role: "ring" }), point(g.a, { ...p, role: "attn" }), point(g.b, { ...p, role: "attn" }));
    } else if (g.kind === "dark") {
      // a radar detection with no AIS: the radar mark, nothing else to draw
      out.push(polygon(circleRing(g.det, 900), { ...p, role: "radar" }), point(g.det, { ...p, role: "attn" }));
    } else if (g.kind === "mismatch") {
      out.push(line([g.rep, g.det], { ...p, role: "gapline" }), point(g.rep, { ...p, role: "lastais" }), polygon(circleRing(g.det, 1300), { ...p, role: "radar" }));
    } else {
      out.push(point(g.last, { ...p, role: "lastais" }));
    }
  }
  return collection(out);
}

/** Every coordinate a case touches, for fitting the camera to it. */
export function caseCoords(c) {
  const g = c.geom;
  return [...(c.track || []).map((t) => t.at), ...[g.last, g.det, g.a, g.b, g.rep].filter(Boolean)];
}

/** Live AIS vessels as points. Course is the heading when reported, else the course over ground. */
export function aisFeatures(vessels) {
  return collection(
    vessels.map((v) => {
      const course = v.hdg ?? v.cog;
      return point([v.lon, v.lat], { mmsi: v.mmsi, moving: v.sog != null && v.sog >= 0.5 && course != null, course: course ?? 0 });
    })
  );
}

/** The fictional lane vessels, shown only while live AIS is off. */
export function demoVesselFeatures(show) {
  return collection(show ? VESSELS.filter((v) => !v.caseId).map((v) => point(v.pos, { id: v.id })) : []);
}

/** Arrow for moving vessels, as an SDF image so its colour follows the theme (icon-color). */
export function addVesselIcon(map) {
  if (map.hasImage(AIS_ICON)) return;
  const size = 40;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.moveTo(20, 3);
  ctx.lineTo(31, 35);
  ctx.lineTo(20, 28);
  ctx.lineTo(9, 35);
  ctx.closePath();
  ctx.fill();
  map.addImage(AIS_ICON, ctx.getImageData(0, 0, size, size), { sdf: true, pixelRatio: 2 });
}

/**
 * Pass footprints with display props. Ordered oldest first so the newest pass is drawn (and picked)
 * on top; `latest` marks the newest pass of each mission, the only one filled.
 */
export function satFeatures(fc, missions) {
  const shown = fc.features.filter((f) => missions[f.properties.mission]);
  const latest = {};
  for (const f of shown) if (!latest[f.properties.mission] || f.properties.start > latest[f.properties.mission].properties.start) latest[f.properties.mission] = f;
  return collection(
    shown
      .slice()
      .sort((a, b) => a.properties.start - b.properties.start)
      .map((f) => {
        const isLatest = latest[f.properties.mission] === f;
        return { ...f, properties: { ...f.properties, latest: isLatest } };
      })
  );
}
