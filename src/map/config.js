// Map settings, following 3d-map/src/app/map/map.config.ts and tracking/tracking.config.ts.
// Zoom thresholds are tuned for a strait (tens of km) instead of a city block.

export const MAP_CONFIG = {
  tileJsonUrl: "/api/gcc-states",
  tilesPath: "/api/gcc-states/{z}/{x}/{y}",
  glyphs: "https://fonts.openmaptiles.org/{fontstack}/{range}.pbf",
  waterTexture: "/map/water-texture.webp",
  minZoom: 4,
  maxZoom: 16,
  // room at the top for the rows of map tools and at the bottom for the replay player
  fitPadding: { top: 125, right: 50, bottom: 110, left: 50 },
  threeD: {
    // past enable3D the camera tilts and the 3D vessels appear; below disable3D it goes flat again
    zoomThresholds: { enable3D: 11, disable3D: 10 },
    pitchSettings: { target3D: 55, target2D: 0 },
    transitionDuration: 1000,
    // vessel models: life size close up (vesselLengthM), never shorter than vesselMinPx on screen
    vesselLengthM: 220,
    vesselMinPx: 60,
  },
  readyFallbackMs: 1500,
};

export const TRACK_CONFIG = {
  speed: 1,
  segmentDurationMs: 2200,
  segmentGapMs: 250,
  minSegmentSteps: 60,
  fitPadding: { top: 130, right: 60, bottom: 110, left: 60 },
  fitMaxZoom: 11.5,
};

export const TRACK_SPEEDS = [1, 2, 4];
