// Long-lived AISStream connection. Follows AISStream's guidance: send a complete subscription within
// three seconds of opening, and reconnect with exponential backoff and jitter. A rejected API key
// backs off for minutes rather than seconds so a bad key does not hammer the service.

import WebSocket from "ws";
import { AIS_CONFIG } from "./config.js";
import { parseMessage } from "./parse.js";
import { explainTlsError, tlsOptions } from "../net.js";

export class AisStream {
  constructor({ onPosition, onStatic, log = console }) {
    this.onPosition = onPosition;
    this.onStatic = onStatic;
    this.log = log;
    this.ws = null;
    this.tls = tlsOptions(log);
    this.attempt = 0;
    this.timer = null;
    this.stopped = false;
    this.status = {
      source: "aisstream",
      configured: Boolean(AIS_CONFIG.apiKey),
      connected: false,
      connectedAt: null,
      lastMessageAt: null,
      messages: 0,
      error: AIS_CONFIG.apiKey ? null : "AISSTREAM_API_KEY is not set",
    };
  }

  start() {
    if (!AIS_CONFIG.apiKey) {
      this.log.warn("[ais] AISSTREAM_API_KEY is not set. Live AIS is off; add it to .env and restart.");
      return;
    }
    this.connect();
  }

  connect() {
    if (this.stopped) return;
    const ws = new WebSocket(AIS_CONFIG.url, this.tls);
    this.ws = ws;
    let authFailed = false;

    ws.on("open", () => {
      ws.send(JSON.stringify({ APIKey: AIS_CONFIG.apiKey, BoundingBoxes: AIS_CONFIG.boundingBoxes, FilterMessageTypes: AIS_CONFIG.messageTypes }));
      Object.assign(this.status, { connected: true, connectedAt: Date.now(), error: null });
      this.log.info("[ais] connected, subscribed to the Gulf and the Gulf of Oman");
    });

    ws.on("message", (data) => {
      const m = parseMessage(data.toString());
      if (!m) return;
      if (m.kind === "error") {
        this.status.error = m.error;
        authFailed = /api ?key|unauthori[sz]ed|forbidden/i.test(m.error);
        this.log.error("[ais] stream error:", m.error);
        return;
      }
      this.attempt = 0;
      this.status.messages++;
      this.status.lastMessageAt = Date.now();
      if (m.kind === "position") this.onPosition(m);
      else this.onStatic(m);
    });

    ws.on("error", (err) => {
      this.status.error = explainTlsError(err.message);
    });

    ws.on("close", (code) => {
      this.status.connected = false;
      if (this.stopped) return;
      const { minMs, maxMs, authErrorMs } = AIS_CONFIG.backoff;
      const base = authFailed ? authErrorMs : Math.min(maxMs, minMs * 2 ** this.attempt++);
      const wait = Math.round(base * (0.5 + Math.random() * 0.5));
      this.log.warn(`[ais] closed (${code}). Reconnecting in ${Math.round(wait / 1000)} s`);
      this.timer = setTimeout(() => this.connect(), wait);
    });
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.ws?.close();
  }
}
