import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// /api goes to the SeaSignal server (npm run server), as in 3d-map/src/proxy.conf.json.
// SEASIGNAL_API points it at another backend, for example a deployed one.
const target = process.env.SEASIGNAL_API || "http://localhost:3100";
const proxy = { "/api": { target, changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, "") } };

export default defineConfig({ plugins: [react()], server: { proxy }, preview: { proxy } });
