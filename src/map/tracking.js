// Framework-agnostic track replay, ported from 3d-map/src/app/tracking/map-tracking.ts.
// Animates a growing polyline between ordered markers by writing to a GeoJSON source.
//
// Playback control is the same as the original: every async loop captures `runId` and exits as soon
// as it changes after an await. Pausing only flips a flag; loops then wait on a resume promise, which
// start/reset/stop also resolve to wake up stale loops. RxJS subjects became a small listener set.

import { TRACK_CONFIG } from "./config.js";
import { collection, getBounds, haversine, interpolate, line } from "./geo.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class MapTracking {
  /**
   * @param {{ map: maplibregl.Map, sourceId: string, config?: object }} options
   * markers: [{ at: [lng, lat], time, text }]
   */
  constructor({ map, sourceId, config }) {
    this.map = map;
    this.sourceId = sourceId;
    this.config = { ...TRACK_CONFIG, ...config };
    this.markers = [];
    this.path = [];
    this.index = 0; // segment being played
    this.step = 0;
    this.playing = false;
    this.runActive = false; // started and not finished or reset (may be paused)
    this.runId = 0;
    this.elapsedMs = 0;
    this.lastTick = 0;
    this.timers = [];
    this.listeners = new Set();
    this.wake = null;
  }

  /** fn(event, tracking) for "progress" | "path" | "index" | "playing" | "start" | "stop". Returns unsubscribe. */
  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  get totalMs() {
    return Math.max(0, this.markers.length - 1) * (this.segmentMs() + this.config.segmentGapMs);
  }

  get progress() {
    const total = this.totalMs;
    return { elapsedMs: Math.min(this.elapsedMs, total), totalMs: total, ratio: total ? Math.min(1, this.elapsedMs / total) : 0 };
  }

  setConfig(config) {
    // keep elapsed time proportional when the speed changes mid-run
    const ratio = this.progress.ratio;
    this.config = { ...this.config, ...config };
    this.elapsedMs = ratio * this.totalMs;
    this.emit("progress");
  }

  /** Loads markers without playing and paints the first point. */
  setMarkers(markers) {
    this.invalidate();
    this.runActive = false;
    this.setPlaying(false);
    this.markers = [...markers];
    this.path = this.markers.length ? [this.markers[0].at] : [];
    this.index = 0;
    this.step = 0;
    this.elapsedMs = 0;
    this.updateSource();
    this.emit("index", -1);
    this.emit("progress");
  }

  start() {
    this.setMarkers(this.markers);
    if (this.markers.length < 2) return;
    this.runActive = true;
    this.setPlaying(true);
    this.lastTick = Date.now();
    this.emit("start");
    this.emit("index", 0);
    void this.run();
  }

  pause() {
    if (!this.playing) return;
    this.tick();
    this.setPlaying(false);
  }

  resume() {
    if (this.playing || !this.runActive) return;
    this.setPlaying(true);
    this.lastTick = Date.now();
    this.resolveWake();
  }

  toggle() {
    if (this.playing) this.pause();
    else if (this.runActive) this.resume();
    else this.start();
  }

  reset() {
    const wasRunning = this.runActive;
    this.setMarkers(this.markers);
    if (wasRunning) this.emit("stop");
  }

  destroy() {
    this.runActive = false;
    this.invalidate();
    this.listeners.clear();
  }

  // ---------------------------------------------------------------- private

  async run() {
    const myRun = this.runId;
    const { fitPadding, fitMaxZoom, segmentGapMs } = this.config;

    while (this.index < this.markers.length - 1) {
      if (myRun !== this.runId) return;
      const from = this.markers[this.index].at;
      const to = this.markers[this.index + 1].at;
      this.map.fitBounds(getBounds([from, to]), { padding: fitPadding, maxZoom: fitMaxZoom, duration: 800 });

      const n = Math.max(this.config.minSegmentSteps, Math.round(haversine(from, to) / 200));
      this.step = 0;
      if (!(await this.playSegment(from, to, n, myRun))) return;

      this.index++;
      this.emit("index", this.index);

      if (segmentGapMs > 0) {
        if (!(await this.waitIfPaused(myRun))) return;
        await sleep(segmentGapMs);
        if (myRun !== this.runId) return;
        this.tick();
      }
      if (!(await this.waitIfPaused(myRun))) return;
    }
    if (myRun === this.runId) this.finish();
  }

  /** Resolves true when the segment finished, false if the run was invalidated. */
  async playSegment(from, to, n, myRun) {
    const pts = interpolate(from, to, n);
    const delay = this.segmentMs() / (pts.length - 1);
    let i = this.step;
    while (i < pts.length - 1) {
      this.step = i;
      if (!(await this.waitIfPaused(myRun))) return false;
      await sleep(delay);
      if (myRun !== this.runId) return false;
      if (!this.playing) continue; // paused while sleeping: retry the same step
      this.path.push(pts[i + 1]);
      this.updateSource();
      this.tick();
      i++;
    }
    return true;
  }

  async waitIfPaused(myRun) {
    while (!this.playing) {
      await new Promise((r) => (this.wake = r));
      if (myRun !== this.runId) return false;
    }
    return myRun === this.runId;
  }

  finish() {
    this.tick();
    this.invalidate();
    this.path = this.markers.map((m) => m.at);
    this.updateSource();
    this.elapsedMs = Math.max(this.elapsedMs, this.totalMs);
    this.emit("progress");
    this.runActive = false;
    this.setPlaying(false);
    this.emit("index", this.markers.length - 1);
    this.timers.push(
      setTimeout(() => this.emit("stop"), 80),
      setTimeout(() => this.map.fitBounds(getBounds(this.markers.map((m) => m.at)), { padding: this.config.fitPadding, maxZoom: this.config.fitMaxZoom }), 500)
    );
  }

  invalidate() {
    this.runId++;
    this.timers.forEach(clearTimeout);
    this.timers = [];
    this.resolveWake();
  }

  resolveWake() {
    const w = this.wake;
    this.wake = null;
    w?.();
  }

  setPlaying(v) {
    this.playing = v;
    this.emit("playing");
  }

  segmentMs() {
    return this.config.segmentDurationMs / (this.config.speed || 1);
  }

  updateSource() {
    this.map.getSource(this.sourceId)?.setData(this.path.length > 1 ? line(this.path) : collection());
    this.emit("path");
  }

  tick() {
    const now = Date.now();
    this.elapsedMs += now - this.lastTick;
    this.lastTick = now;
    this.emit("progress");
  }

  emit(event, value) {
    for (const fn of this.listeners) fn(event, this, value);
  }
}
