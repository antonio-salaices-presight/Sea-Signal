// Base map style on the OpenMapTiles schema, adapted from MAP_THEME in 3d-map/src/app/map/map.config.ts.
// Kept to what a maritime view needs: land, sea, coast, roads near ports, buildings (2D and 3D),
// borders and labels. Every layer's paint is a function of the theme colours so it can be repainted
// in place when light/dark changes (see repaintLayers).

import { MAP_CONFIG } from "./config.js";

const SRC = "openmaptiles";
const REGULAR = ["Open Sans Regular"];
const ITALIC = ["Open Sans Italic"];
const BOLD = ["Open Sans Bold"];

const zoomWidth = (pairs) => ["interpolate", ["exponential", 1.4], ["zoom"], ...pairs.flat()];

export const BASE_LAYERS = [
  { id: "background", type: "background", paint: (c) => ({ "background-color": c.land }) },
  {
    id: "landcover", type: "fill", "source-layer": "landcover",
    filter: ["in", ["get", "class"], ["literal", ["sand", "grass", "wood", "farmland", "wetland"]]],
    paint: (c) => ({ "fill-color": c.landAlt, "fill-opacity": 0.45 }),
  },
  {
    id: "landuse", type: "fill", "source-layer": "landuse", minzoom: 9,
    filter: ["in", ["get", "class"], ["literal", ["residential", "industrial", "commercial", "military", "port"]]],
    paint: (c) => ({ "fill-color": c.landAlt, "fill-opacity": 0.6 }),
  },
  {
    id: "water", type: "fill", "source-layer": "water",
    filter: ["!=", ["get", "intermittent"], 1],
    paint: (c) => ({ "fill-color": c.sea, "fill-antialias": true }),
  },
  {
    id: "coastline", type: "line", "source-layer": "water",
    filter: ["!=", ["get", "intermittent"], 1],
    paint: (c) => ({ "line-color": c.coast, "line-width": zoomWidth([[6, 0.4], [12, 1.2]]), "line-opacity": 0.8 }),
  },
  {
    id: "waterway", type: "line", "source-layer": "waterway", minzoom: 10,
    paint: (c) => ({ "line-color": c.sea, "line-width": zoomWidth([[10, 0.5], [15, 2]]) }),
  },
  {
    id: "aeroway", type: "fill", "source-layer": "aeroway", minzoom: 11, filter: ["==", ["geometry-type"], "Polygon"],
    paint: (c) => ({ "fill-color": c.landAlt, "fill-opacity": 0.8 }),
  },
  {
    id: "road-case", type: "line", "source-layer": "transportation", minzoom: 8,
    filter: ["in", ["get", "class"], ["literal", ["motorway", "trunk", "primary", "secondary", "tertiary"]]],
    layout: { "line-join": "round", "line-cap": "round" },
    paint: (c) => ({ "line-color": c.roadCase, "line-width": zoomWidth([[8, 1], [12, 3], [16, 12]]) }),
  },
  {
    id: "road-minor", type: "line", "source-layer": "transportation", minzoom: 12,
    filter: ["in", ["get", "class"], ["literal", ["minor", "service"]]],
    layout: { "line-join": "round", "line-cap": "round" },
    paint: (c) => ({ "line-color": c.road, "line-width": zoomWidth([[12, 0.5], [16, 6]]) }),
  },
  {
    id: "road", type: "line", "source-layer": "transportation", minzoom: 8,
    filter: ["in", ["get", "class"], ["literal", ["motorway", "trunk", "primary", "secondary", "tertiary"]]],
    layout: { "line-join": "round", "line-cap": "round" },
    paint: (c) => ({ "line-color": c.road, "line-width": zoomWidth([[8, 0.5], [12, 2], [16, 9]]) }),
  },
  {
    id: "building", type: "fill", "source-layer": "building", minzoom: 12, maxzoom: 14,
    paint: (c) => ({ "fill-color": c.building, "fill-opacity": 0.7 }),
  },
  {
    // same idea as "building 3d" in 3d-map, from z14 where the camera is tilted
    id: "building-3d", type: "fill-extrusion", "source-layer": "building", minzoom: 14,
    filter: ["!", ["has", "hide_3d"]],
    paint: (c) => ({
      "fill-extrusion-color": c.building3d,
      "fill-extrusion-height": ["coalesce", ["get", "render_height"], 6],
      "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
      "fill-extrusion-opacity": 0.9,
    }),
  },
  {
    id: "border", type: "line", "source-layer": "boundary",
    filter: ["all", ["<=", ["get", "admin_level"], 2], ["!=", ["get", "disputed"], 1]],
    layout: { "line-join": "round" },
    paint: (c) => ({ "line-color": c.border, "line-width": zoomWidth([[6, 0.8], [12, 1.6]]), "line-dasharray": [3, 2], "line-opacity": 0.8 }),
  },
  ...["Point", "LineString"].map((geom) => ({
    id: "water-label-" + geom.toLowerCase(), type: "symbol", "source-layer": "water_name",
    filter: ["==", ["geometry-type"], geom],
    layout: {
      "text-field": ["coalesce", ["get", "name:en"], ["get", "name:latin"], ["get", "name"]],
      "text-font": ITALIC, "text-size": 13, "text-letter-spacing": 0.08, "text-max-width": 8,
      "symbol-placement": geom === "Point" ? "point" : "line",
    },
    paint: (c) => ({ "text-color": c.waterLabel, "text-halo-color": c.sea, "text-halo-width": 1 }),
  })),
  {
    id: "place-label", type: "symbol", "source-layer": "place", minzoom: 7,
    filter: ["in", ["get", "class"], ["literal", ["city", "town", "village", "island"]]],
    layout: {
      "text-field": ["coalesce", ["get", "name:en"], ["get", "name:latin"], ["get", "name"]],
      "text-font": ["match", ["get", "class"], "city", ["literal", BOLD], ["literal", REGULAR]],
      "text-size": ["match", ["get", "class"], "city", 14, "town", 13, 12],
      "text-max-width": 8,
    },
    paint: (c) => ({ "text-color": c.label, "text-halo-color": c.halo, "text-halo-width": 1.2 }),
  },
  {
    id: "country-label", type: "symbol", "source-layer": "place", maxzoom: 9,
    filter: ["==", ["get", "class"], "country"],
    layout: { "text-field": ["coalesce", ["get", "name:en"], ["get", "name"]], "text-font": BOLD, "text-size": 13, "text-transform": "uppercase", "text-letter-spacing": 0.12 },
    paint: (c) => ({ "text-color": c.labelStrong, "text-halo-color": c.halo, "text-halo-width": 1.2 }),
  },
];

/** The water texture from 3d-map, laid over the token-coloured sea at low opacity. Added once the image loads. */
export const WATER_TEXTURE_LAYER = {
  id: "water-texture", type: "fill", source: SRC, "source-layer": "water",
  filter: ["!=", ["get", "intermittent"], 1],
  paint: (c) => ({ "fill-pattern": "water-pattern", "fill-opacity": c.textureOpacity }),
};

const toSpec = (l, colors, source) => {
  const { paint, ...rest } = l;
  const spec = { ...rest, paint: paint(colors) };
  if (l.type !== "background" && !l.source) spec.source = source;
  return spec;
};

export function buildStyle(colors, tileJson) {
  return {
    version: 8,
    name: "SeaSignal on Presight IPDS",
    glyphs: MAP_CONFIG.glyphs,
    light: { anchor: "viewport", color: "#ffffff", intensity: 0.4, position: [1.2, 90, 60] },
    sources: {
      [SRC]: {
        type: "vector",
        // MapLibre needs an absolute URL; it goes through the dev-server proxy (/api -> tile server).
        tiles: [window.location.origin + MAP_CONFIG.tilesPath],
        minzoom: tileJson.minzoom ?? 0,
        maxzoom: tileJson.maxzoom ?? 14,
        attribution: tileJson.attribution,
      },
    },
    layers: BASE_LAYERS.map((l) => toSpec(l, colors, SRC)),
  };
}

/** Adds layer definitions ({ id, type, paint: colors => ({}) , ... }) to a live map. */
export function addLayers(map, defs, colors, beforeId) {
  for (const l of defs) if (!map.getLayer(l.id)) map.addLayer(toSpec(l, colors), beforeId);
}

/** Re-applies each layer's paint for new theme colours without reloading the style. */
export function repaintLayers(map, defs, colors) {
  for (const l of defs) {
    if (!map.getLayer(l.id)) continue;
    for (const [prop, value] of Object.entries(l.paint(colors))) map.setPaintProperty(l.id, prop, value);
  }
}
