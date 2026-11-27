// Land/sea test from the OpenStreetMap water polygons in the map's .mbtiles (z12), the same tiles the
// map draws. Used to drop radar targets on land and too close to the coast.
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import Database from "better-sqlite3";
import { VectorTile } from "@mapbox/vector-tile";
import Pbf from "pbf";

const here = path.dirname(fileURLToPath(import.meta.url));
const Z = 12;

export class WaterMask {
  constructor(file = process.env.MBTILES_PATH || path.join(here, "../../3d-map/src/assets/gcc-states.mbtiles")) {
    this.db = new Database(file, { readonly: true, fileMustExist: true });
    this.get = this.db.prepare("SELECT tile_data FROM tiles WHERE zoom_level = ? AND tile_column = ? AND tile_row = ?");
    this.cache = new Map();
  }

  polygons(x, y) {
    const key = x + "/" + y;
    if (this.cache.has(key)) return this.cache.get(key);
    const row = this.get.get(Z, x, 2 ** Z - 1 - y);
    const out = [];
    if (row) {
      const t = new VectorTile(new Pbf(zlib.gunzipSync(row.tile_data)));
      const layer = t.layers.water;
      if (layer) for (let i = 0; i < layer.length; i++) {
        const f = layer.feature(i);
        if (f.type === 3) out.push({ extent: f.extent, rings: f.loadGeometry() });
      }
    }
    if (this.cache.size > 500) this.cache.clear();
    this.cache.set(key, out);
    return out;
  }

  /** True when the point is in water (inside an odd number of rings of some water feature). */
  isWater(lon, lat) {
    const n = 2 ** Z;
    const fx = ((lon + 180) / 360) * n;
    const fy = ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n;
    const x = Math.floor(fx);
    const y = Math.floor(fy);
    for (const p of this.polygons(x, y)) {
      const px = (fx - x) * p.extent;
      const py = (fy - y) * p.extent;
      let inside = 0;
      for (const ring of p.rings) if (inRing(px, py, ring)) inside++;
      if (inside % 2) return true;
    }
    return false;
  }

  /** In water, and so is every point on a circle of `bufferM` around it. */
  isOpenWater(lon, lat, bufferM) {
    if (!this.isWater(lon, lat)) return false;
    const dLat = bufferM / 110574;
    const dLon = bufferM / (111320 * Math.cos((lat * Math.PI) / 180));
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * 2 * Math.PI;
      if (!this.isWater(lon + dLon * Math.cos(a), lat + dLat * Math.sin(a))) return false;
    }
    return true;
  }

  close() {
    this.db.close();
  }
}

function inRing(px, py, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > py !== b.y > py && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
