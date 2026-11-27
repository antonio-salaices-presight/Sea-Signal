// Map colours come from the Presight IPDS tokens, so the map follows light/dark like the rest of the app.
// MapLibre cannot parse oklch(), so each token is resolved to rgba through a 1px canvas.

const TOKENS = {
  land: "--segment-track",
  landAlt: "--muted",
  sea: "--info-subtle",
  coast: "--border-strong",
  road: "--card",
  roadCase: "--border",
  building: "--border",
  building3d: "--card-solid",
  border: "--edge",
  label: "--muted-foreground",
  labelStrong: "--foreground",
  halo: "--background",
  waterLabel: "--info",
  lane: "--foreground-subtle",
  zone: "--brand",
  restricted: "--destructive",
  edge: "--edge",
  vessel: "--foreground",
  hull: "--foreground-subtle",
  deck: "--card",
  live: "--info",
  hi: "--severity-high-mark",
  md: "--severity-moderate-mark",
  lo: "--severity-low-mark",
  // satellite footprints: identity colours, not status
  s1: "--cat-violet",
  s2: "--brand",
};

const DARK_OVERRIDES = { land: "--muted", landAlt: "--border", road: "--border-strong", roadCase: "--card", building3d: "--popover", hull: "--muted-foreground", deck: "--foreground" };

let ctx;
function toRgba(value) {
  if (!ctx) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    ctx = canvas.getContext("2d", { willReadFrequently: true });
  }
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = "#000";
  ctx.fillStyle = value;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
  return { r, g, b, a: a / 255 };
}

const css = ({ r, g, b, a }) => `rgba(${r}, ${g}, ${b}, ${+a.toFixed(3)})`;

export const isDark = () => document.documentElement.classList.contains("dark");

/** Resolved colours for the current theme, as rgba strings plus raw channels for Three.js. */
export function readThemeColors() {
  const dark = isDark();
  const style = getComputedStyle(document.documentElement);
  const out = { dark, raw: {} };
  for (const [key, token] of Object.entries(TOKENS)) {
    const name = (dark && DARK_OVERRIDES[key]) || token;
    const rgba = toRgba(style.getPropertyValue(name).trim() || "#888");
    out.raw[key] = rgba;
    out[key] = css(rgba);
  }
  out.glyph = "rgba(255, 255, 255, 1)";
  out.textureOpacity = dark ? 0.22 : 0.12;
  return out;
}

/** Calls fn whenever the theme class on <html> changes. Returns an unsubscribe function. */
export function onThemeChange(fn) {
  let last = isDark();
  const obs = new MutationObserver(() => {
    if (isDark() !== last) {
      last = isDark();
      fn();
    }
  });
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => obs.disconnect();
}
