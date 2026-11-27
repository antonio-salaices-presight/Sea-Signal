import React, { useMemo, useState } from "react";
import { VESSELS } from "../data.js";
import { CATEGORY_LABEL, NAV_LABEL, ago, isLive, useAis } from "../ais/client.js";

const MAX_ROWS = 200;
const FILTERS = [
  ["all", "All"],
  ["moving", "Under way"],
  ["stopped", "Stopped"],
  ["tanker", "Tankers"],
  ["cargo", "Cargo"],
];

export default function Vessels({ onOpen }) {
  const ais = useAis();
  const live = isLive(ais);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("all");

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return [...ais.vessels.values()]
      .filter((v) => {
        if (filter === "moving" && !(v.sog >= 0.5)) return false;
        if (filter === "stopped" && v.sog >= 0.5) return false;
        if ((filter === "tanker" || filter === "cargo") && v.cat !== filter) return false;
        return !needle || String(v.mmsi).includes(needle) || (v.name || "").toLowerCase().includes(needle) || (v.dest || "").toLowerCase().includes(needle);
      })
      .sort((a, b) => b.ts - a.ts);
    // ais.version changes on every live batch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ais.version, q, filter]);

  const now = Date.now();

  return (
    <div className="col">
      <div className="card">
        <div className="line wrap bottom-gap">
          <div className="chips" role="group" aria-label="Filter vessels">
            {FILTERS.map(([k, label]) => (
              <button key={k} className={"chip" + (filter === k ? " on" : "")} aria-pressed={filter === k} onClick={() => setFilter(k)}>{label}</button>
            ))}
          </div>
          <input type="search" placeholder="Search name, MMSI or destination" aria-label="Search name, MMSI or destination" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        {live ? (
          <>
            <div className="tablewrap">
              <table>
                <thead>
                  <tr><th>Vessel</th><th>Type</th><th>Status</th><th>Speed</th><th>Destination</th><th>Last AIS</th></tr>
                </thead>
                <tbody>
                  {rows.slice(0, MAX_ROWS).map((v) => (
                    <tr key={v.mmsi}>
                      <td className="strong">{v.name || "Unnamed vessel"}<span className="meta">MMSI {v.mmsi}{v.imo ? " · IMO " + v.imo : ""}</span></td>
                      <td>{CATEGORY_LABEL[v.cat]}</td>
                      <td>{NAV_LABEL[v.nav] || (v.sog >= 0.5 ? "Moving" : "Stopped")}</td>
                      <td className="mono">{v.sog != null ? v.sog + " kn" : "–"}</td>
                      <td>{v.dest || "–"}</td>
                      <td className="mono">{ago(v.ts, now)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!rows.length && <div className="empty">No vessels match.</div>}
            <p className="note top-gap">
              {rows.length > MAX_ROWS ? `Showing the ${MAX_ROWS} most recently heard of ${rows.length.toLocaleString()} matching vessels. ` : ""}
              Live AIS from AISStream.io for the Persian Gulf, the Strait of Hormuz and the Gulf of Oman. AIS is self-reported and can be wrong or switched off.
            </p>
          </>
        ) : (
          <div className="empty">
            {ais.error || (ais.status?.configured ? "Live AIS is connecting. Vessels appear as positions arrive." : "Live AIS is off. Add AISSTREAM_API_KEY to .env and restart the server.")}
          </div>
        )}
      </div>

      <div className="card">
        <p className="h">Vessels in the demo cases (fictional)</p>
        <div className="tablewrap">
          <table>
            <thead>
              <tr><th>Vessel</th><th>Zone</th><th>AIS status</th><th>Last AIS</th><th>Case</th></tr>
            </thead>
            <tbody>
              {VESSELS.filter((v) => v.caseId).map((v) => (
                <tr key={v.id}>
                  <td className="mono">{v.id}</td>
                  <td>{v.lane}</td>
                  <td><span className={"tag " + (v.status === "Active" ? "lo" : "medium")}>{v.status}</span></td>
                  <td className="mono">{v.last}</td>
                  <td><button className="linkbtn" onClick={() => onOpen(v.caseId)}>{v.caseId}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="note top-gap">IDs are invented and do not match real vessels.</p>
      </div>
    </div>
  );
}
