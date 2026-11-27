// Radar vessel detections (Sentinel-1, matched with AIS) from the SeaSignal server (/api/det).
import { useEffect, useState } from "react";

const API = "/api/det";
export const DET_REFRESH_MS = 5 * 60000;

const ok = (r) => {
  if (!r.ok) throw new Error(r.status);
  return r.json();
};

export const fetchDetections = (hours) => fetch(`${API}/detections?hours=${hours}`).then(ok);
export const chipUrl = (id) => `${API}/chip/${encodeURIComponent(id)}.png`;

export const DET_STATUS = {
  dark: { label: "Possible dark vessel", short: "dark", explain: "Seen by radar with no AIS vessel within 1.5 km, while AIS was reporting enough vessels nearby to vouch for the area." },
  unverified: { label: "Radar detection, unverified", short: "unverified", explain: "No AIS vessel matched it, but AIS coverage at the image time was too thin to say whether it was transmitting." },
  matched: { label: "Matched to AIS", short: "matched", explain: "An AIS vessel was at this spot at the image time." },
  fixed: { label: "Fixed structure", short: "fixed", explain: "Seen at the same spot on another pass: a platform, buoy or wreck rather than a vessel." },
};

/** Detection counts and run state, kept fresh. */
export function useDetStatus(hours = 72) {
  const [data, setData] = useState(null);
  useEffect(() => {
    let alive = true;
    const load = () => fetch(`${API}/status?hours=${hours}`).then(ok).then((d) => alive && setData(d)).catch(() => alive && setData(null));
    load();
    const t = setInterval(load, DET_REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [hours]);
  return data;
}
