// Real cases opened by the server from radar detections with no AIS (/api/cases). The analyst's
// decisions are saved back with PATCH, so they survive a reload and are shared by everyone.
import { useCallback, useEffect, useState } from "react";

const API = "/api/cases";
const REFRESH_MS = 60000;

export function useRadarCases() {
  const [cases, setCases] = useState([]);
  const [error, setError] = useState(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch(API)
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status))))
        .then((j) => alive && (setCases(j.cases), setError(null)))
        .catch(() => alive && setError("Case server unavailable"));
    load();
    const t = setInterval(load, REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  /** Optimistic update, then the server's answer replaces it. Returns false when the save failed. */
  const save = useCallback(async (id, change) => {
    setCases((cs) => cs.map((c) => (c.id === id ? { ...c, ...(change.status ? { status: change.status } : {}), actionState: { ...c.actionState, ...(change.actionState || {}) } } : c)));
    try {
      const r = await fetch(`${API}/${encodeURIComponent(id)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(change) });
      if (!r.ok) throw new Error(r.status);
      const updated = await r.json();
      setCases((cs) => cs.map((c) => (c.id === id ? updated : c)));
      return true;
    } catch {
      return false;
    }
  }, []);

  return { cases, error, save };
}
