// Live AIS in the browser: one initial fetch, then server-sent events from the backend
// (/api/ais/live). The browser never talks to AISStream directly; AISStream does not allow it and
// the API key stays on the server.

import { useEffect, useState } from "react";

const API = "/api/ais";
const listeners = new Set();
const state = { status: null, vessels: new Map(), version: 0, error: null };
let source = null;
let started = false;
let retry = null;

function emit() {
  state.version++;
  for (const fn of listeners) fn(state);
}

function merge(list) {
  for (const v of list) state.vessels.set(v.mmsi, v);
}

/** Drops vessels not heard from within the server's active window. */
function expire() {
  const minutes = state.status?.activeMinutes ?? 60;
  const since = Date.now() - minutes * 60000;
  for (const [mmsi, v] of state.vessels) if (v.ts < since) state.vessels.delete(mmsi);
}

async function load() {
  try {
    const [status, list] = await Promise.all([fetch(API + "/status").then(ok), fetch(API + "/vessels").then(ok)]);
    state.status = status;
    state.error = null;
    merge(list.vessels);
    emit();
    connect();
  } catch (e) {
    state.error = "The SeaSignal server is not running";
    emit();
    clearTimeout(retry);
    retry = setTimeout(load, 10000);
  }
}

function connect() {
  source?.close();
  source = new EventSource(API + "/live");
  source.addEventListener("positions", (e) => {
    merge(JSON.parse(e.data).vessels);
    expire();
    emit();
  });
  source.addEventListener("status", (e) => {
    state.status = JSON.parse(e.data);
    state.error = null;
    emit();
  });
  source.onerror = () => {
    // EventSource reconnects by itself; if the server is gone, fall back to polling load()
    if (source.readyState === EventSource.CLOSED) {
      clearTimeout(retry);
      retry = setTimeout(load, 10000);
    }
  };
}

const ok = (r) => {
  if (!r.ok) throw new Error(r.status);
  return r.json();
};

export function subscribeAis(fn) {
  listeners.add(fn);
  if (!started) {
    started = true;
    load();
  }
  fn(state);
  return () => listeners.delete(fn);
}

/** True when live vessels should replace the demo vessels. */
export const isLive = (s) => Boolean(s.status?.configured && s.vessels.size);

/** React hook: re-renders on every live batch (every ~2 s). */
export function useAis() {
  const [, setVersion] = useState(0);
  useEffect(() => subscribeAis((s) => setVersion(s.version)), []);
  return state;
}

export async function fetchTrack(mmsi, hours = 6) {
  return fetch(`${API}/vessels/${mmsi}/track?hours=${hours}`).then(ok);
}

export const CATEGORY_LABEL = {
  cargo: "Cargo", tanker: "Tanker", passenger: "Passenger", fishing: "Fishing", service: "Tug, pilot or service",
  pleasure: "Pleasure craft", highspeed: "High-speed craft", military: "Military", other: "Other", unknown: "Unknown type",
};

export const NAV_LABEL = {
  0: "Under way", 1: "At anchor", 2: "Not under command", 3: "Restricted manoeuvrability", 4: "Constrained by draught",
  5: "Moored", 6: "Aground", 7: "Fishing", 8: "Under way, sailing", 14: "AIS-SART",
};

export function ago(ts, now = Date.now()) {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 60) return s + " s ago";
  if (s < 3600) return Math.round(s / 60) + " min ago";
  return Math.round(s / 3600) + " h ago";
}
