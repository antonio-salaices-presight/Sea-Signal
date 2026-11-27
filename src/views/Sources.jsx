import React from "react";
import { SOURCES } from "../data.js";
import { gst, hoursText, minutesText, platformName, relative, usePasses } from "../sat/client.js";
import { useDetStatus } from "../det/client.js";

// Sentinel rows are filled from the live catalogue; the rest is static.
const SAT_ROWS = { "Radar (SAR)": "S1", Optical: "S2" };

export default function Sources() {
  const { data: passes, error } = usePasses("hormuz");
  const det = useDetStatus(72);

  const satCells = (mission) => {
    const m = passes?.summary?.[mission];
    if (!m) return { age: error || "Loading…", note: "" };
    return {
      age: m.last ? `Last pass ${relative(m.last.start)}` : "No pass in 14 days",
      note: [
        m.last && `${platformName(m.last.platform)}, ${gst(m.last.start)}.`,
        `${m.passes} passes over Hormuz in ${passes.days} days, typically every ${hoursText(m.medianGapHours)}.`,
        `Published about ${minutesText(m.medianLatencyMinutes)} after acquisition.`,
        m.nextExpected && `Next expected ~${gst(m.nextExpected.at)} (estimated from the ${m.nextExpected.basis}).`,
        mission === "S1" && det && (det.configured
          ? `Vessel detection runs on every pass over ${det.aois.map((a) => a.name).join(", ")}: ${Object.values(det.counts).reduce((a, b) => a + b, 0)} detections in 72 h, ${det.puLast30Days} processing units used in 30 days.`
          : "Vessel detection is off: add the Copernicus OAuth client to the server."),
      ]
        .filter(Boolean)
        .join(" "),
    };
  };

  return (
    <>
      <div className="card">
        <p className="h">Each source, and what it cannot do</p>
        <div className="tablewrap">
          <table>
            <thead>
              <tr><th>Source</th><th>What it gives</th><th>Limit</th><th>Route</th><th>Data age</th></tr>
            </thead>
            <tbody>
              {SOURCES.map((s) => {
                const live = SAT_ROWS[s.name] ? satCells(SAT_ROWS[s.name]) : null;
                return (
                  <tr key={s.name}>
                    <td className="strong">{s.name}<span className="meta">{live ? live.note : s.note}</span></td>
                    <td>{s.gives}</td>
                    <td>{s.limit}</td>
                    <td>{s.route}</td>
                    <td className="mono">{live ? live.age : s.age}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      <div className="card">
        <p className="h">Data routes</p>
        <p className="note big">
          Vessels come from live terrestrial AIS (AISStream.io). Sentinel-1 and Sentinel-2 passes come from the public Copernicus Data Space
          catalogue. Vessels are detected on each Sentinel-1 radar pass over Hormuz and matched to AIS at the image time; a detection is only
          called possibly dark when AIS was reporting enough vessels nearby to vouch for the area. Every source is used within its licence
          terms, and every case shows how old its data is.
        </p>
      </div>
    </>
  );
}
