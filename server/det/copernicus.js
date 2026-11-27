// Copernicus Data Space: OAuth client-credentials token and Sentinel Hub Process API requests for
// Sentinel-1 VV tiles, returned as UINT8 dB codes (dB = v / 5 - 35, 0 = no data).
import https from "node:https";
import { fromArrayBuffer } from "geotiff";
import { explainTlsError, tlsOptions } from "../net.js";
import { DET_CONFIG } from "./config.js";

let token = null;
let tokenExpires = 0;

function post(url, body, headers, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, { method: "POST", ...tlsOptions(), headers: { "content-length": Buffer.byteLength(body), ...headers }, timeout: timeoutMs }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("timeout", () => req.destroy(new Error(`Timeout after ${timeoutMs} ms`)));
    req.on("error", (e) => reject(new Error(explainTlsError(e.message))));
    req.end(body);
  });
}

async function accessToken() {
  if (token && Date.now() < tokenExpires - 60000) return token;
  if (!DET_CONFIG.clientId || !DET_CONFIG.clientSecret) throw new Error("CDSE_CLIENT_ID / CDSE_CLIENT_SECRET are not set");
  const body = new URLSearchParams({ grant_type: "client_credentials", client_id: DET_CONFIG.clientId, client_secret: DET_CONFIG.clientSecret }).toString();
  const r = await post(DET_CONFIG.tokenUrl, body, { "content-type": "application/x-www-form-urlencoded" }, 30000);
  const j = JSON.parse(r.body.toString() || "{}");
  if (r.status !== 200 || !j.access_token) throw new Error(`Copernicus login failed (HTTP ${r.status}): ${j.error_description || j.error || "no token"}`);
  token = j.access_token;
  tokenExpires = Date.now() + (j.expires_in || 600) * 1000;
  return token;
}

const EVALSCRIPT = `//VERSION=3
function setup() { return { input: ["VV", "dataMask"], output: { bands: 1, sampleType: "UINT8" } }; }
function evaluatePixel(s) {
  if (!s.dataMask || s.VV <= 0) return [0];
  var db = 10 * Math.log(s.VV) / Math.LN10;
  return [Math.max(1, Math.min(255, Math.round((db + 35) * 5)))];
}`;

/**
 * One Sentinel-1 VV tile for a pass.
 * @returns {{ img: Uint8Array, W, H, pu: number }}
 */
export async function fetchTile(bbox, W, H, fromMs, toMs) {
  const body = JSON.stringify({
    input: {
      bounds: { bbox, properties: { crs: "http://www.opengis.net/def/crs/EPSG/0/4326" } },
      data: [{ type: "sentinel-1-grd", dataFilter: { timeRange: { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() }, acquisitionMode: "IW", resolution: "HIGH" }, processing: { orthorectify: true, backCoeff: "SIGMA0_ELLIPSOID" } }],
    },
    output: { width: W, height: H, responses: [{ identifier: "default", format: { type: "image/tiff" } }] },
    evalscript: EVALSCRIPT,
  });
  const r = await post(DET_CONFIG.processUrl, body, { "content-type": "application/json", accept: "image/tiff", authorization: "Bearer " + (await accessToken()) });
  if (r.status !== 200) throw new Error(`Process API HTTP ${r.status}: ${r.body.toString().slice(0, 200)}`);
  const tiff = await fromArrayBuffer(r.body.buffer.slice(r.body.byteOffset, r.body.byteOffset + r.body.length));
  const image = await tiff.getImage();
  const [band] = await image.readRasters();
  return { img: band instanceof Uint8Array ? band : Uint8Array.from(band), W: image.getWidth(), H: image.getHeight(), pu: Number(r.headers["x-processingunits-spent"]) || 0 };
}

export const configured = () => Boolean(DET_CONFIG.clientId && DET_CONFIG.clientSecret);
