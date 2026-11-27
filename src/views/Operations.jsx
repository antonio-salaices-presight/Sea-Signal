import React from "react";
import MapView from "../components/MapView.jsx";
import { VESSELS } from "../data.js";
import { isLive, useAis } from "../ais/client.js";
import { gst, platformName, relative, usePasses } from "../sat/client.js";
import CaseDetail, { PriorityTag, CaseStatus, CaseSource } from "../components/CaseDetail.jsx";

const LAYERS = [
  ["ais", "AIS vessels"],
  ["sat", "Sentinel passes"],
  ["radar", "Radar detections"],
  ["lanes", "Traffic lanes"],
  ["zones", "Zones"],
];

export default function Operations({ cases, hidden, selectedId, onSelect, layers, setLayers, onStatus, onAction, onExport }) {
  const selected = cases.find((c) => c.id === selectedId) || cases[0];
  const open = cases.filter((c) => c.status !== "closed");
  const high = open.filter((c) => c.priority === "high").length;
  const ais = useAis();
  const live = isLive(ais);
  const { data: passes } = usePasses("hormuz");
  const s1 = passes?.summary?.S1;

  return (
    <>
      <div className="kpis">
        <div className="card k"><small>Open cases</small><b>{open.length}</b><span>{high} high priority{hidden > 0 ? " · " + hidden + " hidden by thresholds" : ""}</span></div>
        <div className="card k"><small>Vessels tracked</small><b>{live ? ais.vessels.size.toLocaleString() : VESSELS.length}</b><span>{live ? "Live AIS, Gulf and Gulf of Oman" : "Demo vessels · live AIS off"}</span></div>
        <div className="card k"><small>Pending approvals</small><b>{cases.reduce((n, c) => n + Object.values(c.actionState).filter((s) => s === "proposed").length, 0)}</b><span>Suggested actions</span></div>
        <div className="card k">
          <small>Last radar pass · Hormuz</small>
          <b className="mono">{s1?.last ? relative(s1.last.start) : "–"}</b>
          <span>{s1?.last ? `${platformName(s1.last.platform)}, ${gst(s1.last.start)}` : "Satellite catalogue unavailable"}{s1?.nextExpected ? ` · next ~${gst(s1.nextExpected.at)}` : ""}</span>
        </div>
      </div>

      <div className="ops">
        <div className="col">
          <div className="card mapcard">
            <div className="line wrap">
              <div className="chips">
                {LAYERS.map(([k, n]) => (
                  <button key={k} className={"chip" + (layers[k] ? " on" : "")} aria-pressed={layers[k]} onClick={() => setLayers({ ...layers, [k]: !layers[k] })}>{n}</button>
                ))}
              </div>
              <span className="note">{live ? "Live AIS vessels · cases, lanes and zones are fictional" : "Fictional vessels, lanes and zones"} · not for navigation</span>
            </div>
            <MapView cases={cases} selectedId={selected && selected.id} onSelect={onSelect} layers={layers} />
            <div className="legend">
              <span><i className="arrow" />Vessel under way</span>
              <span><i className="dot vessel" />Vessel stopped</span>
              <span><i className="dot lastais" />Last AIS position</span>
              <span><i className="dot radar" />Radar detection</span>
              <span><i className="dash live" />Replayed track</span>
              <span><i className="det dark" />Radar, no AIS (possibly dark)</span>
              <span><i className="det unverified" />Radar, AIS unverified</span>
              <span><i className="det matched" />Radar, matched to AIS</span>
              <span><i className="foot s1" />Sentinel-1 radar</span>
              <span><i className="foot s2" />Sentinel-2 optical</span>
              <span><i className="dot high" />High</span>
              <span><i className="dot medium" />Medium</span>
              <span><i className="dot low" />Low</span>
            </div>
          </div>
          {selected ? (
            <CaseDetail c={selected} onStatus={onStatus} onAction={onAction} onExport={onExport} />
          ) : (
            <div className="card empty">No cases match the current thresholds. Lower them in Settings.</div>
          )}
        </div>

        <div className="card queue">
          <div className="h line"><span>Case queue</span><span>ranked by priority</span></div>
          {cases.map((c, i) => (
            <button key={c.id} className={"qitem" + (selected && c.id === selected.id ? " on" : "")} onClick={() => onSelect(c.id)}>
              <span className={"pin " + c.priority}>{i + 1}</span>
              <span className="qbody">
                <span className="qtop"><span className="row-gap tight"><PriorityTag priority={c.priority} /><CaseSource source={c.source} /></span><CaseStatus status={c.status} /></span>
                <span className="qtitle">{c.title}</span>
                <span className="meta">{c.detector} · {c.confidence}%</span>
              </span>
            </button>
          ))}
          {!cases.length && <div className="empty">No cases match the current thresholds.</div>}
          {hidden > 0 && <p className="note pad">{hidden} case{hidden > 1 ? "s" : ""} hidden by your thresholds.</p>}
        </div>
      </div>
    </>
  );
}
