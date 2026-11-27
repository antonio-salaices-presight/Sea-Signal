// Sentinel-1/2 catalogue in the browser: footprints and passes from the SeaSignal server (/api/sat),
// refreshed every few minutes. The server syncs with Copernicus every 30 minutes.

import { useEffect, useState } from "react";

const API = "/api/sat";
const REFRESH_MS = 5 * 60000;

const ok = (r) => {
  if (!r.ok) throw new Error(r.status);
  return r.json();
};

export const fetchScenes = (hours) => fetch(`${API}/scenes?hours=${hours}`).then(ok);
/** One footprint per pass (the server unions the scenes of each pass). */
export const fetchFootprints = (hours) => fetch(`${API}/footprints?hours=${hours}`).then(ok);
export const fetchPasses = (place) => fetch(`${API}/passes?place=${place}`).then(ok);

/** Passes over a named place ("hormuz", "dubai", "fujairah", "abudhabi"), kept fresh. */
export function usePasses(place = "hormuz") {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetchPasses(place)
        .then((d) => alive && (setData(d), setError(null)))
        .catch(() => alive && setError("Satellite catalogue unavailable"));
    load();
    const t = setInterval(load, REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [place]);
  return { data, error };
}

export const SAT_REFRESH_MS = REFRESH_MS;

export const MISSION_LABEL = { S1: "Sentinel-1 radar", S2: "Sentinel-2 optical" };

/** "sentinel-1c" -> "Sentinel-1C" */
export const platformName = (p) => (p ? "Sentinel-" + p.split("-")[1].toUpperCase() : "");

/** "25 Nov, 06:14 GST" — Gulf Standard Time, the analysts' clock. */
export function gst(t, withDay = true) {
  if (!t) return "–";
  const d = new Date(t);
  const time = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Dubai" });
  if (!withDay) return time + " GST";
  const day = d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Dubai" });
  return `${day}, ${time} GST`;
}

export function hoursText(h) {
  if (h == null) return "–";
  return h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} days`;
}

export function minutesText(m) {
  if (m == null) return "–";
  return m < 90 ? `${Math.round(m)} min` : `${Math.round(m / 6) / 10} h`;
}

export function relative(t, now = Date.now()) {
  const h = (t - now) / 3600000;
  const abs = Math.abs(h);
  const txt = abs < 1 ? `${Math.round(abs * 60)} min` : abs < 48 ? `${Math.round(abs)} h` : `${Math.round(abs / 24)} days`;
  return h < 0 ? `${txt} ago` : `in ${txt}`;
}
