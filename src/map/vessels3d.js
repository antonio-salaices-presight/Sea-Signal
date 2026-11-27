// Three.js vessels on a MapLibre custom layer — the approach 3d-map/src/app/services/map.service.ts
// uses for its trees: one THREE.WebGLRenderer sharing MapLibre's canvas and GL context, objects placed
// in Mercator units, shown only in 3D mode and culled to the viewport.
// Live AIS can mean thousands of vessels, so the models are InstancedMeshes (three draw calls in all)
// rather than one object per vessel, and the hull colour is set per instance from the theme.

import * as THREE from "three";
import maplibregl from "maplibre-gl";
import { MAP_CONFIG } from "./config.js";

const LAYER_ID = "ss-vessels-3d";
const PRIORITY_KEY = { high: "hi", medium: "md", low: "lo" };
const MAX_SHOWN = 2000;

/** Hull outline, bow pointing +y, length 1 (scaled per instance). */
function hullGeometry() {
  const s = new THREE.Shape();
  s.moveTo(-0.12, -0.5);
  s.lineTo(0.12, -0.5);
  s.lineTo(0.125, 0.2);
  s.quadraticCurveTo(0.11, 0.4, 0, 0.5);
  s.quadraticCurveTo(-0.11, 0.4, -0.125, 0.2);
  s.closePath();
  return new THREE.ExtrudeGeometry(s, { depth: 0.1, bevelEnabled: false });
}

const rgb = ({ r, g, b }) => new THREE.Color(r / 255, g / 255, b / 255);

export function createVesselLayer() {
  let scene, camera, renderer, map;
  let visible = false;
  let colors = null;
  let vessels = []; // { pos: [lng, lat], heading, priority?, merc, unit }
  let meshes = null;

  const geos = {
    hull: hullGeometry(),
    bridge: new THREE.BoxGeometry(0.2, 0.16, 0.14).translate(0, -0.32, 0.17),
    stack: new THREE.CylinderGeometry(0.035, 0.035, 0.1, 12).rotateX(Math.PI / 2).translate(0, -0.44, 0.27),
  };
  const mats = {
    hull: new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.1, side: THREE.DoubleSide }),
    bridge: new THREE.MeshStandardMaterial({ roughness: 0.6, side: THREE.DoubleSide }),
    stack: new THREE.MeshStandardMaterial({ roughness: 0.5, side: THREE.DoubleSide }),
  };

  function makeMeshes() {
    meshes = Object.fromEntries(
      Object.keys(geos).map((k) => {
        const m = new THREE.InstancedMesh(geos[k], mats[k], MAX_SHOWN);
        m.count = 0;
        m.frustumCulled = false; // instances span the map; MapLibre's camera is not THREE's
        // create the colour attribute up front, so the shader is compiled with instance colours
        if (k !== "bridge") m.setColorAt(0, new THREE.Color(1, 1, 1));
        scene.add(m);
        return [k, m];
      })
    );
  }

  /** Model length in metres: life size close up, never shorter than vesselMinPx on screen. */
  function lengthAt(lat) {
    const metresPerPx = (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** map.getZoom());
    return Math.max(MAP_CONFIG.threeD.vesselLengthM, metresPerPx * MAP_CONFIG.threeD.vesselMinPx);
  }

  const m4 = new THREE.Matrix4();
  const rot = new THREE.Matrix4();
  const col = new THREE.Color();

  function update() {
    if (!meshes || !map) return;
    let n = 0;
    if (visible && colors) {
      const b = map.getBounds();
      const pad = 0.05;
      const neutral = rgb(colors.raw.hull);
      for (const v of vessels) {
        if (n >= MAX_SHOWN) break;
        const [lng, lat] = v.pos;
        if (lat > b.getNorth() + pad || lat < b.getSouth() - pad || lng > b.getEast() + pad || lng < b.getWest() - pad) continue;
        const s = v.unit * lengthAt(lat);
        // T * S (flip y: Mercator y grows southward) * Rz(heading)
        rot.makeRotationZ((-(v.heading || 0) * Math.PI) / 180);
        m4.makeScale(s, -s, s).multiply(rot).setPosition(v.merc.x, v.merc.y, v.merc.z);
        col.copy(v.priority ? rgb(colors.raw[PRIORITY_KEY[v.priority]]) : neutral);
        for (const m of Object.values(meshes)) m.setMatrixAt(n, m4);
        meshes.hull.setColorAt(n, col);
        meshes.stack.setColorAt(n, col);
        n++;
      }
    }
    for (const m of Object.values(meshes)) {
      m.count = n;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    map.triggerRepaint();
  }

  function applyColors() {
    if (!colors) return;
    mats.hull.color.set(0xffffff); // the instance colour carries the hue
    mats.stack.color.set(0xffffff);
    mats.bridge.color = rgb(colors.raw.deck);
  }

  const layer = {
    id: LAYER_ID,
    type: "custom",
    renderingMode: "3d",
    onAdd(m, gl) {
      map = m;
      scene = new THREE.Scene();
      camera = new THREE.Camera();
      renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true });
      renderer.autoClear = false;
      scene.add(new THREE.AmbientLight(0xffffff, 1.1));
      const sun = new THREE.DirectionalLight(0xffffff, 1.2);
      sun.position.set(0.5, -0.7, 1);
      scene.add(sun);
      makeMeshes();
      update();
    },
    render(gl, matrix) {
      if (!renderer) return;
      camera.projectionMatrix = new THREE.Matrix4().fromArray(matrix);
      renderer.resetState();
      renderer.render(scene, camera);
    },
    onRemove() {
      renderer?.dispose();
      renderer = scene = camera = meshes = undefined;
    },
  };

  return {
    layer,
    /** list: [{ pos: [lng, lat], heading, priority? }] */
    setVessels(list) {
      vessels = list.map((v) => {
        const merc = maplibregl.MercatorCoordinate.fromLngLat(v.pos, 0);
        return { pos: v.pos, heading: v.heading, priority: v.priority, merc, unit: merc.meterInMercatorCoordinateUnits() };
      });
      update();
    },
    setVisible(on) {
      visible = on;
      update();
    },
    setColors(c) {
      colors = c;
      applyColors();
      update();
    },
    updateVisibility: update,
    stats: () => ({ vessels: vessels.length, shown: meshes?.hull.count ?? 0, visible, ready: !!renderer }),
    dispose() {
      Object.values(geos).forEach((g) => g.dispose());
      Object.values(mats).forEach((m) => m.dispose());
    },
  };
}
