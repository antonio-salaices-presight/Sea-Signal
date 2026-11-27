// All data in this file is fictional demo data. Vessels, positions and times are invented.

export const PRIORITY = { high: "High", medium: "Medium", low: "Low" };
export const PRIORITY_RANK = { high: 0, medium: 1, low: 2 };

// Map geometry is [lng, lat] in the Strait of Hormuz. Lanes, zones and positions are invented
// for the demo: they are not the real traffic separation scheme and must not be used for navigation.
// Lanes are listed in the direction of travel.
export const OUTBOUND = [[55.65, 26.38], [55.85, 26.45], [56.05, 26.52], [56.25, 26.56], [56.45, 26.56], [56.58, 26.48], [56.66, 26.32], [56.74, 26.12]];
export const INBOUND = [[56.8, 26.2], [56.72, 26.4], [56.62, 26.58], [56.45, 26.66], [56.25, 26.66], [56.05, 26.6], [55.85, 26.52], [55.65, 26.45]];
export const ZONES = [
  { id: "anchorage", name: "Anchorage", kind: "anchorage", ring: [[55.86, 26.26], [56.0, 26.26], [56.02, 26.33], [55.88, 26.34]] },
  { id: "restricted", name: "Restricted area", kind: "restricted", ring: [[56.86, 26.36], [56.98, 26.36], [56.98, 26.46], [56.86, 26.46]] },
];
export const COVERAGE_EDGE = [[56.5, 26.06], [57.0, 26.12]];
export const MAP_BOUNDS = [[55.7, 26.08], [57.0, 26.76]];
// the whole area live AIS covers: the Persian Gulf, the Strait of Hormuz and the Gulf of Oman
export const GULF_BOUNDS = [[47.8, 22.4], [60.2, 30.4]];

// Point at fraction t (0..1) of a lane, with the heading of travel in degrees from north.
function along(line, t) {
  const seg = line.slice(1).map((b, i) => [line[i], b, Math.hypot(b[0] - line[i][0], b[1] - line[i][1])]);
  let d = t * seg.reduce((n, s) => n + s[2], 0);
  for (const [a, b, len] of seg) {
    if (d <= len || b === line[line.length - 1]) {
      const k = len ? Math.min(1, d / len) : 0;
      const heading = (Math.atan2((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), b[1] - a[1]) * 180) / Math.PI;
      return { pos: [+(a[0] + (b[0] - a[0]) * k).toFixed(4), +(a[1] + (b[1] - a[1]) * k).toFixed(4)], heading: (heading + 360) % 360 };
    }
    d -= len;
  }
}

const OUT_AT = [0.04, 0.17, 0.3, 0.44, 0.58, 0.7, 0.86];
const IN_AT = [0.08, 0.22, 0.47, 0.6, 0.74, 0.92];

export const VESSELS = [
  ...OUT_AT.map((t, i) => ({ id: "AIS-" + String(401 + i).padStart(4, "0"), ...along(OUTBOUND, t), lane: "Outbound lane", last: "14:52", status: "Active", caseId: null })),
  ...IN_AT.map((t, i) => ({ id: "AIS-" + String(421 + i).padStart(4, "0"), ...along(INBOUND, t), lane: "Inbound lane", last: "14:52", status: "Active", caseId: null })),
  { id: "AIS-0412", pos: [56.38, 26.66], heading: 270, lane: "Inbound lane", last: "14:05", status: "Gap", caseId: "C-0142" },
  { id: "AIS-0455", pos: [56.12, 26.36], heading: 140, lane: "Open water", last: "14:50", status: "Stopped", caseId: "C-0143" },
  { id: "AIS-0456", pos: [56.1215, 26.3615], heading: 320, lane: "Open water", last: "14:49", status: "Stopped", caseId: "C-0143" },
  { id: "AIS-0463", pos: [56.7, 26.3], heading: 0, lane: "Open water", last: "14:41", status: "Active", caseId: "C-0144" },
  { id: "AIS-0471", pos: [56.74, 26.13], heading: 165, lane: "Outbound lane", last: "14:31", status: "Gap", caseId: "C-0145" },
];

export const CASES0 = [
  {
    id: "C-0142",
    title: "Inbound vessel stopped transmitting",
    priority: "high",
    detector: "AIS gap + unmatched radar detection",
    confidence: 78,
    duration: 47,
    facts: [
      ["Last AIS signal", "14:05, inbound lane"],
      ["Radar detection", "14:52, near the last position"],
      ["Silent for", "47 minutes"],
      ["Matching AIS message", "None"],
    ],
    innocent: ["Coverage gap in this part of the strait", "Equipment fault", "GNSS interference"],
    evidence: ["AIS track and last message (AIS-0412)", "Radar image, 14:52", "Vessel history", "Map with lanes and zones", "Detector rule and version"],
    actions: [
      { id: "a1", title: "Request a new radar pass over the last position", why: "47 minutes without AIS and one unmatched detection." },
      { id: "a2", title: "Check the vessel's registry data and recent port calls", why: "Confirms identity and shows earlier AIS gaps." },
      { id: "a3", title: "Ask the nearest patrol to verify visually", why: "The only way to confirm the vessel's identity on site." },
    ],
    geom: { kind: "gap", last: [56.38, 26.66], det: [56.3, 26.7], marker: [56.3, 26.7] },
    track: [
      { at: [56.8, 26.2], time: "12:40", text: "Entered the strait on the inbound lane" },
      { at: [56.72, 26.4], time: "13:05", text: "Normal speed, 12 knots" },
      { at: [56.62, 26.58], time: "13:30", text: "Normal speed, 11 knots" },
      { at: [56.45, 26.66], time: "13:55", text: "Slowing down" },
      { at: [56.38, 26.66], time: "14:05", text: "Last AIS message" },
      { at: [56.3, 26.7], time: "14:52", text: "Radar detection with no AIS" },
    ],
  },
  {
    id: "C-0143",
    title: "Two vessels stopped together outside an anchorage",
    priority: "medium",
    detector: "Possible ship-to-ship transfer",
    confidence: 66,
    duration: 95,
    facts: [
      ["Stopped together since", "13:20"],
      ["Distance between vessels", "Under 200 m"],
      ["Location", "Open water, outside any anchorage"],
      ["Before stopping", "One vessel had an AIS gap"],
    ],
    innocent: ["Waiting for a pilot or a berth", "Mechanical assistance", "Authorized bunkering or supply"],
    evidence: ["AIS tracks for both vessels (AIS-0455, AIS-0456)", "Radar image showing both vessels", "Anchorage and zone layer", "Detector rule and version"],
    actions: [
      { id: "a1", title: "Request an optical image of the location in daylight", why: "Shows whether the vessels are alongside each other." },
      { id: "a2", title: "Compare with the vessels' declared destinations", why: "A stop away from both routes is harder to explain." },
      { id: "a3", title: "Ask the port authority about transfer permits", why: "Rules out an authorized operation." },
    ],
    geom: { kind: "pair", a: [56.12, 26.36], b: [56.1215, 26.3615], marker: [56.121, 26.361] },
    track: [
      { at: [55.85, 26.45], time: "12:30", text: "AIS-0455 on the outbound lane" },
      { at: [56.0, 26.42], time: "12:55", text: "Left the lane. AIS gap starts" },
      { at: [56.1, 26.38], time: "13:15", text: "AIS back, slowing down" },
      { at: [56.12, 26.36], time: "13:20", text: "Stopped next to AIS-0456" },
    ],
  },
  {
    id: "C-0144",
    title: "Reported and radar positions differ",
    priority: "medium",
    detector: "Position mismatch",
    confidence: 59,
    duration: null,
    facts: [
      ["Reported AIS position", "14:40"],
      ["Radar position", "14:41"],
      ["Difference", "About 6 km"],
      ["Nearby vessels", "Two others also look offset"],
    ],
    innocent: ["GNSS interference in the area", "Timing offset between AIS and the image", "A different vessel next to the reported one"],
    evidence: ["AIS message at 14:40 (AIS-0463)", "Radar image, 14:41", "Positions of nearby vessels", "Detector rule and version"],
    actions: [
      { id: "a1", title: "Compare with the reported positions of nearby vessels", why: "Several offsets in one area point to interference." },
      { id: "a2", title: "Re-check with the next radar pass", why: "Separates a timing offset from a real mismatch." },
      { id: "a3", title: "Mark the area as possible GNSS interference", why: "Helps analysts discount similar cases here." },
    ],
    geom: { kind: "mismatch", rep: [56.7, 26.3], det: [56.745, 26.335], marker: [56.745, 26.335] },
    track: [
      { at: [56.74, 26.12], time: "13:50", text: "AIS-0463 heading north" },
      { at: [56.7, 26.22], time: "14:15", text: "Normal speed, 9 knots" },
      { at: [56.7, 26.3], time: "14:40", text: "Reported AIS position" },
      { at: [56.745, 26.335], time: "14:41", text: "Radar position, about 6 km away" },
    ],
  },
  {
    id: "C-0145",
    title: "AIS lost at the edge of coastal coverage",
    priority: "low",
    detector: "AIS gap",
    confidence: 41,
    duration: 22,
    facts: [
      ["Last AIS signal", "14:31, outbound lane"],
      ["Location", "Edge of coastal AIS coverage"],
      ["Silent for", "22 minutes"],
      ["Radar detection", "None yet"],
    ],
    innocent: ["The vessel left coastal coverage (most likely)", "Delay in satellite AIS"],
    evidence: ["AIS track (AIS-0471)", "Coverage layer", "Detector rule and version"],
    actions: [
      { id: "a1", title: "Wait for the next satellite AIS update", why: "A short gap here is usually coverage." },
      { id: "a2", title: "Close the case if the vessel reappears", why: "Keeps the queue to cases that need a person." },
    ],
    geom: { kind: "edge", last: [56.74, 26.13], marker: [56.74, 26.13] },
    track: [
      { at: [56.45, 26.56], time: "13:40", text: "AIS-0471 on the outbound lane" },
      { at: [56.58, 26.48], time: "13:58", text: "Normal speed, 13 knots" },
      { at: [56.66, 26.32], time: "14:15", text: "Normal speed, 13 knots" },
      { at: [56.74, 26.13], time: "14:31", text: "Last AIS, edge of coastal coverage" },
    ],
  },
].map((c) => ({ ...c, source: "demo", status: "new", actionState: Object.fromEntries(c.actions.map((a) => [a.id, "proposed"])) }));

export const SOURCES = [
  { name: "AIS, terrestrial (live)", gives: "Identity, position, speed", limit: "Can be off or false; gaps far from shore", route: "AISStream.io, through the SeaSignal server", age: "Live", note: "Community receivers: good near Dubai, Abu Dhabi and Fujairah, thinner in the open Gulf and mid-strait." },
  { name: "AIS, satellite", gives: "Offshore coverage", limit: "Delay and gaps", route: "Licensed feed (demo)", age: "Updated 14:30", note: "Positions can be tens of minutes old." },
  { name: "Radar (SAR)", gives: "Vessels day and night, through cloud", limit: "No identity, revisit gaps", route: "Copernicus Data Space, Sentinel-1 (public)", age: "", note: "" },
  { name: "Optical", gives: "Vessel type and detail", limit: "Daylight and clear sky only", route: "Copernicus Data Space, Sentinel-2 (public)", age: "", note: "Not usable after dark." },
  { name: "Map layers", gives: "Lanes, ports, anchorages, restricted areas", limit: "Must be kept current", route: "Public or from the authority", age: "Loaded", note: "Replace with the authority's own zones." },
  { name: "Registries", gives: "Flag, owner, history", limit: "Quality varies", route: "Licensed (demo)", age: "Loaded", note: "Used for identity checks." },
];

export const nowTime = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
