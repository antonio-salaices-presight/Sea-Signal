// Turns AISStream messages into flat position and static records. AISStream has changed field casing
// over time (MetaData.latitude vs MetaData.Latitude), so every read tolerates both.

const pick = (o, ...keys) => {
  if (!o) return undefined;
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
};

const cleanText = (s) => {
  if (typeof s !== "string") return null;
  const t = s.replace(/@+/g, " ").replace(/\s+/g, " ").trim();
  return t || null;
};

// AIS "not available" sentinels
const okLat = (v) => typeof v === "number" && v >= -90 && v <= 90;
const okLon = (v) => typeof v === "number" && v >= -180 && v <= 180;
const sog = (v) => (typeof v === "number" && v >= 0 && v < 102.3 ? v : null);
const cog = (v) => (typeof v === "number" && v >= 0 && v < 360 ? v : null);
const heading = (v) => (typeof v === "number" && v >= 0 && v < 360 ? v : null);

const POSITION_TYPES = ["PositionReport", "StandardClassBPositionReport", "ExtendedClassBPositionReport"];

/** @returns {{ kind: "position", ... } | { kind: "static", ... } | { kind: "error", error } | null} */
export function parseMessage(raw) {
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch {
    return null;
  }
  if (msg.error) return { kind: "error", error: String(msg.error) };

  const type = msg.MessageType;
  const meta = msg.MetaData || {};
  const body = msg.Message?.[type];
  const mmsi = Number(pick(meta, "MMSI") ?? pick(body, "UserID"));
  if (!type || !Number.isInteger(mmsi) || mmsi <= 0) return null;
  const metaName = cleanText(pick(meta, "ShipName", "shipName"));

  if (POSITION_TYPES.includes(type)) {
    const lat = pick(body, "Latitude") ?? pick(meta, "latitude", "Latitude");
    const lon = pick(body, "Longitude") ?? pick(meta, "longitude", "Longitude");
    if (!okLat(lat) || !okLon(lon) || (lat === 0 && lon === 0)) return null;
    return {
      kind: "position",
      mmsi,
      lat,
      lon,
      sog: sog(pick(body, "Sog")),
      cog: cog(pick(body, "Cog")),
      heading: heading(pick(body, "TrueHeading")),
      nav: type === "PositionReport" ? pick(body, "NavigationalStatus") ?? null : null,
      cls: type === "PositionReport" ? "A" : "B",
      name: metaName,
      ts: Date.now(),
    };
  }

  if (type === "ShipStaticData") {
    const dim = pick(body, "Dimension") || {};
    const length = (dim.A || 0) + (dim.B || 0);
    const beam = (dim.C || 0) + (dim.D || 0);
    return {
      kind: "static",
      mmsi,
      name: cleanText(pick(body, "Name")) || metaName,
      callsign: cleanText(pick(body, "CallSign")),
      imo: Number(pick(body, "ImoNumber")) || null,
      type: Number(pick(body, "Type")) || null,
      destination: cleanText(pick(body, "Destination")),
      length: length || null,
      beam: beam || null,
      draught: Number(pick(body, "MaximumStaticDraught")) || null,
    };
  }

  if (type === "StaticDataReport") {
    // class B static data comes in two parts: A carries the name, B the type, call sign and size
    const a = body?.ReportA;
    const b = body?.ReportB;
    const out = { kind: "static", mmsi, name: metaName };
    if (a?.Valid !== false && a?.Name) out.name = cleanText(a.Name) || out.name;
    if (b && b.Valid !== false) {
      const dim = b.Dimension || {};
      out.type = Number(b.ShipType) || null;
      out.callsign = cleanText(b.CallSign);
      out.length = (dim.A || 0) + (dim.B || 0) || null;
      out.beam = (dim.C || 0) + (dim.D || 0) || null;
    }
    return out;
  }
  return null;
}

/** Broad ship category from the AIS ship type code. */
export function shipCategory(type) {
  if (!type) return "unknown";
  if (type === 30) return "fishing";
  if (type === 35) return "military";
  if (type === 36 || type === 37) return "pleasure";
  if ((type >= 31 && type <= 34) || (type >= 50 && type <= 59)) return "service";
  if (type >= 40 && type <= 49) return "highspeed";
  if (type >= 60 && type <= 69) return "passenger";
  if (type >= 70 && type <= 79) return "cargo";
  if (type >= 80 && type <= 89) return "tanker";
  return "other";
}
