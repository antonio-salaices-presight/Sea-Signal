import React, { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { MAP_BOUNDS, GULF_BOUNDS, VESSELS } from "../data.js";
import { CATEGORY_LABEL, NAV_LABEL, ago, fetchTrack, isLive, subscribeAis } from "../ais/client.js";
import { DET_REFRESH_MS, DET_STATUS, chipUrl, fetchDetections } from "../det/client.js";
import { MISSION_LABEL, SAT_REFRESH_MS, fetchFootprints, gst, minutesText, platformName, relative } from "../sat/client.js";
import { MAP_CONFIG, TRACK_SPEEDS } from "../map/config.js";
import { collection, getBounds, point } from "../map/geo.js";
import { BASE_LAYERS, WATER_TEXTURE_LAYER, addLayers, buildStyle, repaintLayers } from "../map/style.js";
import { DET_LAYERS, OVERLAY_LAYERS, SAT_LAYERS, SRC, TOGGLES, addSources, addVesselIcon, aisFeatures, caseCoords, caseFeatures, demoVesselFeatures, satFeatures, setData } from "../map/overlays.js";
import { onThemeChange, readThemeColors } from "../map/theme.js";
import { createVesselLayer } from "../map/vessels3d.js";
import { MapTracking } from "../map/tracking.js";

// Live map of the Gulf on MapLibre + vector tiles, following 3d-map/src/app/map/map.component.ts:
// tiles from the local .mbtiles server, a 3D tilt past a zoom threshold, Three.js models on a custom
// layer, and the track replay engine. Vessels come from live AIS (server/ais) when it is configured;
// otherwise, and for the cases, the positions are fictional.

const SAT_WINDOWS = [
  [24, "24 h"],
  [72, "3 days"],
  [168, "7 days"],
];

const REGIONS = [
  ["hormuz", "Hormuz", MAP_BOUNDS],
  ["gulf", "Gulf and Gulf of Oman", GULF_BOUNDS],
];

// below this width the player sits under the map (styles.css), so the camera needs no room for it
const narrow = (el) => el.clientWidth < 600;

const fmt = (ms) => {
  const s = Math.round(ms / 1000);
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
};

/** Popup content for one radar detection. DOM, so text is never parsed as HTML. */
function detectionCard(p, at) {
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const st = DET_STATUS[p.status] || DET_STATUS.unverified;
  const vessel = typeof p.vessel === "string" ? JSON.parse(p.vessel) : p.vessel;
  const card = el("div", "vcard");
  card.append(el("b", "vc-name", st.label), el("span", "vc-sub", `${platformName(p.platform)} radar · ${gst(p.t)} · ${relative(p.t)}`));
  const img = el("img", "vc-thumb vc-chip");
  img.src = chipUrl(p.id);
  img.alt = "Radar image around the detection, 640 m across";
  img.addEventListener("error", () => img.remove());
  card.append(img);
  const dl = el("dl", "vc-facts");
  const rows = [
    ["Estimated length", p.length_m ? `~${p.length_m} m` : "–"],
    ["Brightness", `${p.peak_db} dB over sea at ${p.bg_db} dB`],
    ["Position", `${at[1].toFixed(4)}° N, ${at[0].toFixed(4)}° E`],
  ];
  if (p.status === "matched") rows.push(["AIS vessel", `${vessel?.name || "MMSI " + p.mmsi} · ${p.match_m} m away (${p.match_how})`]);
  else rows.push(["AIS vessels around", `${p.coverage} at the image time`]);
  for (const [k, v] of rows) {
    const row = el("div");
    row.append(el("dt", null, k), el("dd", null, v));
    dl.append(row);
  }
  card.append(dl, el("span", "vc-note", st.explain));
  return card;
}

/** Popup content for the Sentinel passes under a click, newest first. DOM, so text is never parsed as HTML. */
function sceneCard(passes) {
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const first = passes[0];
  const card = el("div", "vcard");
  card.append(el("b", "vc-name", `${platformName(first.platform)} · ${first.mission === "S1" ? "radar" : "optical"}`), el("span", "vc-sub", `${gst(first.start)} · ${relative(first.start)}`));
  if (first.thumb) {
    const img = el("img", "vc-thumb");
    img.src = first.thumb;
    img.alt = `Quicklook of the ${MISSION_LABEL[first.mission]} pass`;
    img.addEventListener("error", () => img.replaceWith(el("span", "vc-note", "Quicklook not available")));
    card.append(img);
  }
  const dl = el("dl", "vc-facts");
  const rows = [
    ["Orbit", `${first.orbit || "–"}${first.relOrbit != null ? ", relative " + first.relOrbit : ""}`],
    first.mission === "S1" ? ["Product", `IW GRD, 10 m · ${first.scenes} ${first.scenes === 1 ? "scene" : "scenes"}`] : ["Cloud cover", first.cloud != null ? `${first.cloud} % average · ${first.scenes} tiles` : "–"],
    ["Published", first.published ? `${minutesText((first.published - first.start) / 60000)} after acquisition` : "–"],
  ];
  for (const [k, v] of rows) {
    const row = el("div");
    row.append(el("dt", null, k), el("dd", null, v));
    dl.append(row);
  }
  card.append(dl);
  if (passes.length > 1) {
    card.append(el("span", "vc-sub", "Earlier passes over this point:"));
    const list = el("ul", "vc-list");
    for (const p of passes.slice(1, 6)) list.append(el("li", null, `${platformName(p.platform)} · ${gst(p.start)}${p.mission === "S2" && p.cloud != null ? ` · ${p.cloud} % cloud` : ""}`));
    card.append(list);
  }
  card.append(el("span", "vc-note", "Catalogue only: vessel detection on these passes is the next phase."));
  return card;
}

/** Popup content for a live vessel. Built as DOM, so AIS text is never parsed as HTML. */
function vesselCard(v, onTrack) {
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const card = el("div", "vcard");
  card.append(el("b", "vc-name", v.name || "Unnamed vessel"), el("span", "vc-sub", `MMSI ${v.mmsi} · ${CATEGORY_LABEL[v.cat] || "Unknown type"}`));
  const dl = el("dl", "vc-facts");
  const rows = [
    ["Status", NAV_LABEL[v.nav] || (v.sog != null && v.sog >= 0.5 ? "Moving" : "Stopped")],
    ["Speed", v.sog != null ? `${v.sog} kn` : "Not reported"],
    ["Course", v.cog != null ? `${Math.round(v.cog)}°` : "Not reported"],
    ["Destination", v.dest || "Not reported"],
    ["Size", v.len ? `${v.len} × ${v.beam || "?"} m` : "Not reported"],
    ["Last AIS", ago(v.ts)],
  ];
  for (const [k, val] of rows) {
    const row = el("div");
    row.append(el("dt", null, k), el("dd", null, val));
    dl.append(row);
  }
  const btn = el("button", "btn small vc-track", "Show last 6 h track");
  btn.type = "button";
  btn.addEventListener("click", () => onTrack(btn));
  card.append(dl, btn);
  return card;
}

export default function MapView({ cases, selectedId, onSelect, layers }) {
  const box = useRef();
  const mapRef = useRef();
  const vesselsRef = useRef();
  const trackRef = useRef();
  const pinsRef = useRef(new Map());
  const cursorRef = useRef();
  const popupRef = useRef();
  const lastSelected = useRef(selectedId);
  const casesRef = useRef(cases);
  casesRef.current = cases;
  const liveRef = useRef([]); // live AIS vessels, for the 3D layer
  const vesselPopupRef = useRef();
  const scenePopupRef = useRef();
  const detPopupRef = useRef();
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  const [status, setStatus] = useState("loading");
  const [is3D, setIs3D] = useState(false);
  const [player, setPlayer] = useState({ playing: false, active: false, ratio: 0, elapsedMs: 0, totalMs: 0, speed: 1 });
  const [satHours, setSatHours] = useState(72);
  // radar first: it is the mission that sees vessels at night and through cloud
  const [satMissions, setSatMissions] = useState({ S1: true, S2: false });
  const [sat, setSat] = useState({ count: 0, latest: {}, error: null });
  const [det, setDet] = useState({ total: 0, byStatus: {}, latest: null, error: null });
  const satRaw = useRef(null);
  const [ais, setAis] = useState({ live: false, count: 0, configured: false, connected: false, error: null });

  const selected = cases.find((c) => c.id === selectedId);
  const ready = status === "ready";

  // ── create the map once ────────────────────────────────────────────
  useEffect(() => {
    let map;
    let cancelled = false;
    let offTheme;
    let fallback;
    let cullTimer;

    fetch(MAP_CONFIG.tileJsonUrl)
      .then((r) => {
        if (!r.ok) throw new Error("tile server " + r.status);
        return r.json();
      })
      .then((tileJson) => {
        if (cancelled) return;
        let colors = readThemeColors();
        map = new maplibregl.Map({
          container: box.current,
          style: buildStyle(colors, tileJson),
          bounds: MAP_BOUNDS,
          fitBoundsOptions: { padding: narrow(box.current) ? 24 : MAP_CONFIG.fitPadding },
          minZoom: MAP_CONFIG.minZoom,
          maxZoom: MAP_CONFIG.maxZoom,
          maxPitch: 70,
          attributionControl: false,
          cooperativeGestures: false,
        });
        mapRef.current = map;
        if (import.meta.env.DEV) window.__seasignalMap = map; // for debugging in the console
        map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
        // bottom edge belongs to the replay player
        map.addControl(new maplibregl.ScaleControl({ maxWidth: 100, unit: "metric" }), "top-right");
        map.addControl(new maplibregl.AttributionControl({ compact: true }), "top-right");

        map.on("load", () => {
          map
            .loadImage(MAP_CONFIG.waterTexture)
            .then((img) => {
              if (!map.hasImage("water-pattern")) map.addImage("water-pattern", img.data);
              addLayers(map, [WATER_TEXTURE_LAYER], colors, "coastline");
            })
            .catch((e) => console.warn("Water texture not loaded:", e));

          addSources(map);
          addVesselIcon(map);
          addLayers(map, OVERLAY_LAYERS, colors);

          const vessels = createVesselLayer();
          vessels.setColors(colors);
          map.addLayer(vessels.layer);
          vesselsRef.current = vessels;
          if (import.meta.env.DEV) window.__seasignalVessels = vessels;
          trackRef.current = new MapTracking({ map, sourceId: SRC.trackActive, config: narrow(box.current) ? { fitPadding: 30 } : {} });

          // zoom-based 3D, as MapService.checkAndUpdate3D in 3d-map. The tilt waits for the current
          // camera move to end: an easeTo started mid-animation would cancel a fitBounds in flight.
          const t = MAP_CONFIG.threeD;
          let mode3D = false;
          let tiltQueued = false;
          const applyTilt = () => {
            tiltQueued = false;
            const want = mode3D ? t.pitchSettings.target3D : t.pitchSettings.target2D;
            if (Math.abs(map.getPitch() - want) > 1) map.easeTo({ pitch: want, ...(mode3D ? {} : { bearing: 0 }), duration: t.transitionDuration });
          };
          const check3D = () => {
            const z = map.getZoom();
            const next = z >= t.zoomThresholds.enable3D ? true : z <= t.zoomThresholds.disable3D ? false : mode3D;
            if (next === mode3D) return;
            mode3D = next;
            setIs3D(next);
            if (!tiltQueued) {
              tiltQueued = true;
              if (map.isMoving()) map.once("moveend", applyTilt);
              else applyTilt();
            }
          };
          map.on("zoom", check3D);
          map.on("zoom", () => vessels.updateVisibility());
          map.on("move", () => {
            clearTimeout(cullTimer);
            cullTimer = setTimeout(() => vessels.updateVisibility(), 50);
          });

          // ready on `idle`; the custom layer can keep the map from idling, so fall back after a moment
          const markReady = () => {
            clearTimeout(fallback);
            map.off("idle", markReady);
            if (!cancelled) setStatus("ready");
          };
          fallback = setTimeout(markReady, MAP_CONFIG.readyFallbackMs);
          map.once("idle", markReady);
        });

        offTheme = onThemeChange(() => {
          colors = readThemeColors();
          repaintLayers(map, [...BASE_LAYERS, WATER_TEXTURE_LAYER, ...OVERLAY_LAYERS], colors);
          vesselsRef.current?.setColors(colors);
        });
      })
      .catch((e) => {
        console.warn("Map tiles unavailable:", e);
        if (!cancelled) setStatus("error");
      });

    return () => {
      cancelled = true;
      clearTimeout(fallback);
      clearTimeout(cullTimer);
      offTheme?.();
      trackRef.current?.destroy();
      pinsRef.current.forEach((m) => m.remove());
      pinsRef.current.clear();
      cursorRef.current?.remove();
      popupRef.current?.remove();
      vesselPopupRef.current?.remove();
      scenePopupRef.current?.remove();
      detPopupRef.current?.remove();
      vesselsRef.current?.dispose();
      map?.remove();
    };
  }, []);

  // ── tracking events -> cursor, arrival popup, reached points, player state ──
  useEffect(() => {
    const tracking = trackRef.current;
    const map = mapRef.current;
    if (!ready || !tracking) return;

    const renderPoints = (reachedIndex) =>
      setData(map, SRC.trackPoints, collection(tracking.markers.map((m, i) => point(m.at, { time: m.time, reached: i <= reachedIndex }))));

    const cursor = () => {
      if (!cursorRef.current) {
        const el = document.createElement("div");
        el.className = "track-cursor";
        cursorRef.current = new maplibregl.Marker({ element: el });
      }
      if (!cursorRef.current.getElement().isConnected) cursorRef.current.setLngLat([0, 0]).addTo(map);
      return cursorRef.current;
    };

    const showArrival = (k) => {
      const m = tracking.markers[k];
      if (!m) return;
      popupRef.current ??= new maplibregl.Popup({ closeButton: false, closeOnClick: false, anchor: "top", offset: 12, maxWidth: "240px", className: "track-popup" });
      const el = document.createElement("div");
      const time = document.createElement("b");
      time.textContent = m.time;
      const text = document.createElement("span");
      text.textContent = m.text;
      el.append(time, text);
      popupRef.current.setLngLat(m.at).setDOMContent(el).addTo(map);
    };

    const off = tracking.subscribe((event, t, value) => {
      if (event === "path" && t.runActive) {
        const tip = t.path[t.path.length - 1];
        if (tip) cursor().setLngLat(tip);
      } else if (event === "index") {
        renderPoints(value);
        if (value < 0) popupRef.current?.remove();
        else showArrival(value);
      } else if (event === "stop") {
        cursorRef.current?.remove();
      }
      if (event === "progress" || event === "playing" || event === "index") {
        const p = t.progress;
        setPlayer({ playing: t.playing, active: t.runActive, ratio: p.ratio, elapsedMs: p.elapsedMs, totalMs: p.totalMs, speed: t.config.speed });
      }
    });
    return off;
  }, [ready]);

  // ── case geometry, pins and 3D vessels follow the visible cases ──────
  useEffect(() => {
    const map = mapRef.current;
    if (!ready) return;
    setData(map, SRC.cases, caseFeatures(cases, selectedId));

    const pins = pinsRef.current;
    for (const [id, m] of pins) if (!cases.some((c) => c.id === id)) (m.remove(), pins.delete(id));
    cases.forEach((c, i) => {
      let m = pins.get(c.id);
      if (!m) {
        const el = document.createElement("button");
        el.type = "button";
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          onSelectRef.current(c.id);
        });
        m = new maplibregl.Marker({ element: el, anchor: "bottom", offset: [0, -10] }).setLngLat(c.geom.marker).addTo(map);
        pins.set(c.id, m);
      }
      const el = m.getElement();
      // toggle classes: MapLibre keeps its own positioning classes on this element
      el.classList.add("mpin");
      for (const p of ["high", "medium", "low"]) el.classList.toggle(p, c.priority === p);
      el.classList.toggle("is-sel", c.id === selectedId);
      el.textContent = i + 1;
      el.setAttribute("aria-label", "Case " + (i + 1) + ": " + c.title);
      el.setAttribute("aria-pressed", c.id === selectedId);
    });

    refresh3D();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, cases, selectedId]);

  /** 3D models: live AIS vessels (or the demo lane vessels without it) plus the demo case vessels. */
  function refresh3D() {
    const priorityOf = Object.fromEntries(casesRef.current.map((c) => [c.id, c.priority]));
    const demo = VESSELS.filter((v) => v.caseId || !liveRef.current.length).map((v) => ({ pos: v.pos, heading: v.heading, priority: priorityOf[v.caseId] }));
    const live = liveRef.current.map((v) => ({ pos: [v.lon, v.lat], heading: v.hdg ?? v.cog ?? 0 }));
    vesselsRef.current?.setVessels([...live, ...demo]);
  }

  // ── live AIS: positions every ~2 s from the backend ────────────────
  useEffect(() => {
    const map = mapRef.current;
    if (!ready) return;
    return subscribeAis((s) => {
      const live = isLive(s);
      const list = live ? [...s.vessels.values()] : [];
      liveRef.current = list;
      setData(map, SRC.ais, aisFeatures(list));
      setData(map, SRC.vessels, demoVesselFeatures(!live));
      refresh3D();
      setAis({ live, count: list.length, configured: Boolean(s.status?.configured), connected: Boolean(s.status?.connected), error: s.error || s.status?.error || null });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  // ── Sentinel-1/2 passes in the chosen window, refreshed every few minutes ──
  const paintPasses = (fc, missions) => {
    const map = mapRef.current;
    const data = satFeatures(fc, missions);
    setData(map, SRC.sat, data);
    const latest = Object.fromEntries(data.features.filter((f) => f.properties.latest).map((f) => [f.properties.mission, f.properties]));
    setSat({ count: data.features.length, latest, error: null });
  };
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    const load = () =>
      fetchFootprints(satHours)
        .then((fc) => {
          if (!alive) return;
          satRaw.current = fc;
          paintPasses(fc, satMissions);
        })
        .catch(() => alive && setSat({ count: 0, latest: {}, error: "Satellite catalogue unavailable" }));
    load();
    const t = setInterval(load, SAT_REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, satHours]);
  useEffect(() => {
    if (ready && satRaw.current) paintPasses(satRaw.current, satMissions);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [satMissions]);

  // ── radar vessel detections in the same window, refreshed every few minutes ──
  useEffect(() => {
    const map = mapRef.current;
    if (!ready) return;
    let alive = true;
    const load = () =>
      fetchDetections(satHours)
        .then((fc) => {
          if (!alive) return;
          setData(map, SRC.det, fc);
          const byStatus = {};
          let latest = null;
          for (const f of fc.features) {
            byStatus[f.properties.status] = (byStatus[f.properties.status] || 0) + 1;
            if (!latest || f.properties.t > latest) latest = f.properties.t;
          }
          setDet({ total: fc.features.length, byStatus, latest, error: null });
        })
        .catch(() => alive && setDet({ total: 0, byStatus: {}, latest: null, error: "Detections unavailable" }));
    load();
    const t = setInterval(load, DET_REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [ready, satHours]);

  // ── click a detection: what the radar saw, and why it is or is not a concern ──
  useEffect(() => {
    const map = mapRef.current;
    if (!ready) return;
    const onClick = (e) => {
      const f = e.features?.[0];
      if (!f) return;
      detPopupRef.current?.remove();
      detPopupRef.current = new maplibregl.Popup({ closeButton: true, closeOnClick: true, maxWidth: "300px", className: "vessel-popup", offset: 10 })
        .setLngLat(f.geometry.coordinates)
        .setDOMContent(detectionCard(f.properties, f.geometry.coordinates))
        .addTo(map);
    };
    const enter = () => (map.getCanvas().style.cursor = "pointer");
    const leave = () => (map.getCanvas().style.cursor = "");
    for (const id of DET_LAYERS) {
      map.on("click", id, onClick);
      map.on("mouseenter", id, enter);
      map.on("mouseleave", id, leave);
    }
    return () => {
      for (const id of DET_LAYERS) {
        map.off("click", id, onClick);
        map.off("mouseenter", id, enter);
        map.off("mouseleave", id, leave);
      }
    };
  }, [ready]);

  // ── footprints: hover highlights one pass, click lists the passes over that point ──
  useEffect(() => {
    const map = mapRef.current;
    if (!ready) return;
    const above = ["ss-det", "ss-ais-moving", "ss-ais-still", "ss-vessel", "ss-case-lastais", "ss-case-attn"];
    const overSomethingElse = (point) => map.queryRenderedFeatures(point, { layers: above.filter((id) => map.getLayer(id)) }).length > 0;
    let hovered = null;
    const setHover = (id) => {
      if (hovered === id) return;
      if (hovered != null) map.setFeatureState({ source: SRC.sat, id: hovered }, { hover: false });
      hovered = id;
      if (id != null) map.setFeatureState({ source: SRC.sat, id }, { hover: true });
    };
    const onMove = (e) => {
      const f = e.features?.[0];
      if (!f || overSomethingElse(e.point)) return setHover(null);
      setHover(f.id);
      map.getCanvas().style.cursor = "pointer";
    };
    const onLeave = () => {
      setHover(null);
      map.getCanvas().style.cursor = "";
    };
    const onClick = (e) => {
      // vessels and case marks are drawn over footprints and win the click
      if (overSomethingElse(e.point)) return;
      const passes = (e.features || []).map((f) => f.properties).sort((a, b) => b.start - a.start);
      if (!passes.length) return;
      scenePopupRef.current?.remove();
      scenePopupRef.current = new maplibregl.Popup({ closeButton: true, closeOnClick: true, maxWidth: "300px", className: "vessel-popup", offset: 8 })
        .setLngLat(e.lngLat)
        .setDOMContent(sceneCard(passes))
        .addTo(map);
    };
    for (const id of SAT_LAYERS) {
      map.on("mousemove", id, onMove);
      map.on("mouseleave", id, onLeave);
      map.on("click", id, onClick);
    }
    return () => {
      for (const id of SAT_LAYERS) {
        map.off("mousemove", id, onMove);
        map.off("mouseleave", id, onLeave);
        map.off("click", id, onClick);
      }
    };
  }, [ready]);

  // ── click a live vessel: details, and its recent track on demand ────
  useEffect(() => {
    const map = mapRef.current;
    if (!ready) return;
    const layersIds = ["ss-ais-moving", "ss-ais-still"];
    const clearSelection = () => {
      map.setFilter("ss-ais-selected", ["==", ["get", "mmsi"], -1]);
      setData(map, SRC.aisTrack, collection());
    };
    const onClick = (e) => {
      const f = e.features?.[0];
      if (!f) return;
      const mmsi = f.properties.mmsi;
      const v = liveRef.current.find((x) => x.mmsi === mmsi);
      if (!v) return;
      // detach the previous popup first, so its close handler does not clear this selection
      const previous = vesselPopupRef.current;
      vesselPopupRef.current = null;
      previous?.remove();
      map.setFilter("ss-ais-selected", ["==", ["get", "mmsi"], mmsi]);
      setData(map, SRC.aisTrack, collection());
      const popup = new maplibregl.Popup({ closeButton: true, closeOnClick: true, maxWidth: "280px", className: "vessel-popup", offset: 12 })
        .setLngLat([v.lon, v.lat])
        .setDOMContent(vesselCard(v, async (btn) => {
          btn.disabled = true;
          btn.textContent = "Loading track…";
          try {
            const { points } = await fetchTrack(mmsi, 6);
            const coords = points.map((p) => [p[0], p[1]]);
            if (coords.length < 2) {
              btn.textContent = "No track yet";
              return;
            }
            setData(map, SRC.aisTrack, collection([{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } }]));
            map.fitBounds(getBounds(coords), { padding: 80, maxZoom: 11, duration: 800 });
            btn.textContent = `Track shown · ${points.length} points`;
          } catch {
            btn.textContent = "Track unavailable";
          }
        }))
        .addTo(map);
      popup.on("close", () => {
        if (vesselPopupRef.current === popup) clearSelection();
      });
      vesselPopupRef.current = popup;
    };
    const enter = () => (map.getCanvas().style.cursor = "pointer");
    const leave = () => (map.getCanvas().style.cursor = "");
    for (const id of layersIds) {
      map.on("click", id, onClick);
      map.on("mouseenter", id, enter);
      map.on("mouseleave", id, leave);
    }
    return () => {
      for (const id of layersIds) {
        map.off("click", id, onClick);
        map.off("mouseenter", id, enter);
        map.off("mouseleave", id, leave);
      }
    };
  }, [ready]);

  // ── layer toggles; vessels are dots in 2D and models in 3D ──────────
  useEffect(() => {
    const map = mapRef.current;
    if (!ready) return;
    for (const [key, ids] of Object.entries(TOGGLES)) {
      for (const id of ids) {
        const on = layers[key] && !(id === "ss-vessel" && is3D);
        if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
      }
    }
    vesselsRef.current?.setVisible(layers.ais && is3D);
  }, [ready, layers, is3D]);

  // ── selection: load its track into the player and fly to it ─────────
  useEffect(() => {
    const map = mapRef.current;
    const tracking = trackRef.current;
    if (!ready || !tracking) return;
    const c = cases.find((x) => x.id === selectedId);
    tracking.setMarkers(c?.track || []);
    cursorRef.current?.remove();
    setData(map, SRC.trackFull, c?.track?.length > 1 ? collection([{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: c.track.map((t) => t.at) } }]) : collection());
    if (c && lastSelected.current !== selectedId) {
      map.fitBounds(getBounds(caseCoords(c)), { padding: narrow(box.current) ? 30 : { top: 130, right: 70, bottom: 110, left: 70 }, maxZoom: 10.5, duration: 900 });
    }
    lastSelected.current = selectedId;
    // cases is read for the lookup only; re-running on every status change would reset the replay
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, selectedId]);

  const tracking = trackRef.current;
  const fitRegion = (bounds) => mapRef.current?.fitBounds(bounds, { padding: narrow(box.current) ? 24 : MAP_CONFIG.fitPadding, pitch: 0, bearing: 0, duration: 900 });

  return (
    <div className="mapbox">
      <div ref={box} className="mapcanvas" role="region" aria-label="Map of the Gulf and the Strait of Hormuz with live AIS vessels, traffic lanes and numbered cases" />

      {status === "loading" && <div className="mapstate">Loading map…</div>}
      {status === "error" && (
        <div className="mapstate">
          <b>The map tiles are not running.</b>
          <span>Start the tile server with <code>npm run tiles</code>, then reload.</span>
        </div>
      )}

      {ready && (
        <div className="maptools">
          <div className="chips regions" role="group" aria-label="Area">
            {REGIONS.map(([k, label, bounds]) => (
              <button key={k} className="chip" onClick={() => fitRegion(bounds)}>{label}</button>
            ))}
          </div>
          {layers.sat && (
            <>
              <div className="chips regions toggles" role="group" aria-label="Sentinel missions">
                {[["S1", "Radar"], ["S2", "Optical"]].map(([k, label]) => (
                  <button key={k} className={"chip" + (satMissions[k] ? " on" : "")} aria-pressed={satMissions[k]} onClick={() => setSatMissions((m) => ({ ...m, [k]: !m[k] }))}>
                    {label}
                  </button>
                ))}
              </div>
              <div className="chips regions toggles" role="group" aria-label="Sentinel passes window">
                {SAT_WINDOWS.map(([h, label]) => (
                  <button key={h} className={"chip" + (satHours === h ? " on" : "")} aria-pressed={satHours === h} onClick={() => setSatHours(h)}>
                    {label}
                  </button>
                ))}
              </div>
            </>
          )}
          <span className="mapmode">
            <i className={"livedot" + (ais.live ? " on" : "")} />
            {ais.live
              ? `Live AIS · ${ais.count.toLocaleString()} ${ais.count === 1 ? "vessel" : "vessels"}`
              : ais.configured
                ? ais.connected ? "Live AIS · waiting for vessels" : "Live AIS · reconnecting"
                : "Demo vessels · live AIS off"}
            {is3D ? " · 3D, models enlarged" : ""}
          </span>
          {layers.sat && (
            <span className="mapmode">
              {sat.error
                ? "Satellite catalogue offline"
                : ["S1", "S2"]
                    .filter((m) => sat.latest[m])
                    .map((m) => `Latest ${m === "S1" ? "radar" : "optical"} over the Gulf: ${platformName(sat.latest[m].platform)}, ${gst(sat.latest[m].start)}`)
                    .join(" · ") || "No passes in this window"}
            </span>
          )}
          {layers.radar && !det.error && det.total > 0 && (
            <span className="mapmode">
              {`${det.total} vessels detected by radar over Hormuz, last image ${gst(det.latest)}`}
              {det.byStatus.dark ? ` · ${det.byStatus.dark} possibly dark` : ""}
              {det.byStatus.unverified === det.total ? " · AIS too thin to verify" : ""}
            </span>
          )}
        </div>
      )}

      {ready && selected && selected.track?.length > 1 && (
        <div className="player" aria-label="Track replay">
          <button
            className="btn p small playbtn"
            onClick={() => tracking?.toggle()}
            aria-label={player.playing ? "Pause replay" : player.active ? "Resume replay" : "Replay AIS track"}
          >
            {player.playing ? "Pause" : player.active ? "Resume" : "Replay track"}
          </button>
          <div className="pl-body">
            <div className="pl-top">
              <span className="pl-title">{selected.id} · AIS track</span>
              <span className="pl-time">{fmt(player.elapsedMs)} / {fmt(player.totalMs)}</span>
            </div>
            <div className="pl-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(player.ratio * 100)}>
              <i style={{ width: player.ratio * 100 + "%" }} />
            </div>
          </div>
          <div className="chips pl-speeds" role="group" aria-label="Replay speed">
            {TRACK_SPEEDS.map((s) => (
              <button key={s} className={"chip" + (player.speed === s ? " on" : "")} aria-pressed={player.speed === s} onClick={() => tracking?.setConfig({ speed: s })}>
                {s}×
              </button>
            ))}
          </div>
          <button className="btn small" onClick={() => tracking?.reset()} disabled={!player.active && player.ratio === 0}>Reset</button>
        </div>
      )}
    </div>
  );
}
