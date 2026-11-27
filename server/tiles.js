// Serves the OpenMapTiles vector tiles in an .mbtiles file (same approach as 3d-map/server/tile-server.js).
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import Database from "better-sqlite3";

const here = path.dirname(fileURLToPath(import.meta.url));
export const TILESET_ID = "gcc-states";

export function tilesRouter() {
  const file = process.env.MBTILES_PATH || path.join(here, "../3d-map/src/assets/gcc-states.mbtiles");
  const db = new Database(file, { readonly: true, fileMustExist: true });

  const metadata = {};
  for (const row of db.prepare("SELECT name, value FROM metadata").all()) metadata[row.name] = row.value;

  const vectorLayers = metadata.json ? JSON.parse(metadata.json).vector_layers : [];
  const bounds = (metadata.bounds || "-180,-85.0511,180,85.0511").split(",").map(Number);
  const center = (metadata.center || "0,0,0").split(",").map(Number);
  const minzoom = Number(metadata.minzoom ?? 0);
  const maxzoom = Number(metadata.maxzoom ?? 15);
  const getTile = db.prepare("SELECT tile_data FROM tiles WHERE zoom_level = ? AND tile_column = ? AND tile_row = ?");

  const router = express.Router();

  router.get("/", (req, res) => {
    res.json({
      tilejson: "2.2.0",
      name: metadata.name || TILESET_ID,
      description: metadata.description,
      attribution: metadata.attribution,
      version: metadata.version,
      format: metadata.format || "pbf",
      bounds,
      center,
      minzoom,
      maxzoom,
      tiles: [`${req.protocol}://${req.get("host")}/${TILESET_ID}/{z}/{x}/{y}`],
      vector_layers: vectorLayers,
    });
  });

  router.get("/:z/:x/:y", (req, res) => {
    const z = Number(req.params.z);
    const x = Number(req.params.x);
    const y = Number(req.params.y.replace(/\.\w+$/, ""));
    if (![z, x, y].every(Number.isInteger)) return res.status(400).end();
    if (z < minzoom || z > maxzoom) return res.status(204).end();

    // MBTiles stores rows in TMS order (Y flipped from the XYZ scheme MapLibre requests).
    const row = getTile.get(z, x, 2 ** z - 1 - y);
    if (!row) return res.status(204).end();

    res.set({
      "Content-Type": "application/x-protobuf",
      "Content-Encoding": metadata.compression === "gzip" ? "gzip" : undefined,
      "Cache-Control": "public, max-age=86400",
    });
    res.end(row.tile_data);
  });

  return { router, close: () => db.close(), file };
}
