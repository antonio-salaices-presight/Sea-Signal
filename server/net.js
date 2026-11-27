// Outbound HTTPS shared by the AIS stream and the satellite catalogue. Networks that inspect TLS
// (Zscaler and the like) re-sign certificates with their own root, which Node does not read from the
// macOS keychain; EXTRA_CA_CERTS points at that root (see .env.example).
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import tls from "node:tls";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
let cached;

/** { ca } with the default roots plus EXTRA_CA_CERTS, or {} when it is not set. */
export function tlsOptions(log = console) {
  if (cached) return cached;
  const file = process.env.EXTRA_CA_CERTS;
  cached = {};
  if (!file) return cached;
  const abs = path.resolve(root, file);
  try {
    cached = { ca: [...tls.rootCertificates, fs.readFileSync(abs, "utf8")] };
    log.info(`[net] trusting the extra CA in ${path.relative(root, abs)}`);
  } catch (e) {
    log.error(`[net] EXTRA_CA_CERTS could not be read (${abs}): ${e.message}`);
  }
  return cached;
}

/** Explains the error a TLS-inspecting proxy causes, which Node reports cryptically. */
export const explainTlsError = (msg) =>
  /issuer certificate|self[- ]signed/i.test(msg) ? `${msg}. A proxy is re-signing TLS: set EXTRA_CA_CERTS to its root CA (see .env.example)` : msg;

/** JSON over HTTPS with the shared TLS options. Follows up to 3 redirects. */
export function requestJson(url, { method = "GET", body, headers = {}, timeoutMs = 60000 } = {}, redirects = 3) {
  return new Promise((resolve, reject) => {
    const data = body == null ? null : typeof body === "string" ? body : JSON.stringify(body);
    const req = https.request(
      url,
      {
        method,
        ...tlsOptions(),
        headers: { accept: "application/json", ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}), ...headers },
        timeout: timeoutMs,
      },
      (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirects > 0) {
          res.resume();
          return resolve(requestJson(new URL(res.headers.location, url).href, { method, body, headers, timeoutMs }, redirects - 1));
        }
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (text += c));
        res.on("end", () => {
          if (res.statusCode >= 400) return reject(new Error(`HTTP ${res.statusCode} from ${new URL(url).host}: ${text.slice(0, 200)}`));
          try {
            resolve(JSON.parse(text));
          } catch {
            reject(new Error(`Invalid JSON from ${new URL(url).host}`));
          }
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error(`Timeout after ${timeoutMs} ms (${new URL(url).host})`)));
    req.on("error", (e) => reject(new Error(explainTlsError(e.message))));
    if (data) req.write(data);
    req.end();
  });
}
