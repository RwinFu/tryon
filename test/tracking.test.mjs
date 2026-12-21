import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { FaceTracker, applyQ } from "../src/engine/tracking.js";

// A projected skull fixture; pupil spacing shortens with yaw but physical PD is fixed.
function result(yaw = 0, roll = 0, matrixScale = 1, blink = false) {
  const q = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(0, yaw, roll, "YXZ"),
  );
  const matrix = new THREE.Matrix4().compose(
    new THREE.Vector3(),
    q,
    new THREE.Vector3().setScalar(matrixScale),
  );
  const lms = Array.from({ length: 478 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  const point = (i, x, y) => {
    const p = new THREE.Vector3(x, y, 0).applyQuaternion(q);
    lms[i] = {
      x: (320 + p.x * 2) / 640,
      y: (220 - p.y * 2) / 480,
      z: (-p.z * 2) / 640,
    };
  };
  point(468, -31.5, 0);
  point(473, 31.5, 0);
  point(33, -46, 0);
  point(133, -17, 0);
  point(362, 17, 0);
  point(263, 46, 0);
  point(159, -31.5, blink ? 0 : 4);
  point(145, -31.5, blink ? 0 : -4);
  point(386, 31.5, blink ? 0 : 4);
  point(374, 31.5, blink ? 0 : -4);
  for (const [start, center] of [
    [469, -31.5],
    [474, 31.5],
  ]) {
    point(start, center - 5.85, 0);
    point(start + 1, center, 5.85);
    point(start + 2, center + 5.85, 0);
    point(start + 3, center, -5.85);
  }
  point(6, 0, -5);
  point(4, 0, -25);
  point(152, 0, -100);
  point(10, 0, 70);
  point(234, -70, -30);
  point(454, 70, -30);
  point(188, -9, -12);
  point(412, 9, -12);
  return {
    faceLandmarks: [lms],
    facialTransformationMatrixes: [{ data: matrix.toArray() }],
  };
}
function tracker(options = {}) {
  const old = globalThis.document;
  globalThis.document = { createElement: () => ({}) };
  const tr = new FaceTracker({ pd: 63, autoPd: false, ...options });
  globalThis.document = old;
  tr.resize(640, 480);
  return tr;
}
const close = (a, b, tol = 1e-5) =>
  assert.ok(Math.abs(a - b) < tol, `${a} != ${b}`);

test("yaw does not double-shrink the millimetre scale", () => {
  for (const yaw of [0, 0.2, -0.4, 0.6]) {
    const p = tracker().solve(result(yaw), 100);
    close(p.scale, 2);
    close(p.faceWmm, 140);
    close(p.quality.yaw, Math.abs(yaw));
  }
});
test("roll is not reported as yaw; scaled matrices give unit rotations without DOMMatrix", () => {
  const p = tracker().solve(result(0, 0.4, 1.3), 100);
  close(p.quality.yaw, 0);
  close(Math.hypot(...p.q), 1);
  close(p.q[2], Math.sin(0.2));
});
test("vertex distance follows face normal and projects correctly off-axis", () => {
  const p = tracker().solve(result(0.4), 100);
  const front = applyQ(p.q, [0, 0, 1]);
  const k = (p.camZ - p.z) / p.camZ;
  close((p.x - 320) * k, front[0] * 13 * p.scale);
  close((240 - p.y) * k, 20 + front[1] * 13 * p.scale);
  close(p.z, front[2] * 13 * p.scale);
});
test("looking sideways does not translate the skull anchor", () => {
  const a = result(),
    b = result();
  for (const i of [468, 473]) b.faceLandmarks[0][i].x += 0.007;
  close(tracker().solve(a, 100).x, tracker().solve(b, 100).x);
});
test("auto-PD ignores yaw and blinks; photos calibrate on their first valid frame", () => {
  const tr = tracker({ autoPd: true });
  for (let i = 0; i < 30; i++) tr.solve(result(0.6), 100 + i * 33);
  assert.equal(tr.pdSamples.length, 0);
  tr.solve(result(0, 0, 1, true), 1200);
  assert.equal(tr.pdSamples.length, 0);
  tr.photoMode = true;
  tr.solve(result(), 1300);
  assert.equal(tr.pdLocked, true);
  close(tr.pdMm, 63, 0.1);
});
test("tracking reset preserves manual PD and forgets another face calibration", () => {
  const tr = tracker();
  tr.pdMm = 67;
  tr.solve(result(), 100);
  tr.resetTracking();
  assert.equal(tr.pose, null);
  assert.equal(tr.pdMm, 67);
  tr.autoPd = true;
  tr.resetTracking();
  assert.equal(tr.pdMm, 63);
  assert.equal(tr.pdLocked, false);
});
test("image detection switches modes and restores VIDEO even on failure", async () => {
  const tr = tracker();
  const calls = [];
  tr._imgCv = { width: 0, height: 0, getContext: () => ({ drawImage() {} }) };
  tr.landmarker = {
    setOptions: async (o) => calls.push(o.runningMode),
    detect: () => result(),
  };
  const out = await tr.processImage({ width: 2560, height: 1920 });
  assert.ok(out.pose);
  assert.equal(out.canvas.width, 1280);
  assert.equal(out.canvas.height, 960);
  assert.deepEqual(calls, ["IMAGE", "VIDEO"]);
  assert.equal(tr.photoMode, true);
  const pose = tr.pose;
  calls.length = 0;
  tr.landmarker.detect = () => {
    throw new Error("bad image");
  };
  assert.equal(await tr.processImage({ width: 400, height: 400 }), null);
  assert.deepEqual(calls, ["IMAGE", "VIDEO"]);
  assert.equal(tr.pose, pose);
});

test("brief detector misses do not flicker, but a lost face is eventually hidden", () => {
  const tr = tracker();
  tr.video = { videoWidth: 640, videoHeight: 480, currentTime: 0 };
  tr.landmarker = { detectForVideo: () => result() };
  const pose = tr.process(100, true);
  assert.ok(pose);
  tr.landmarker.detectForVideo = () => ({ faceLandmarks: [] });
  for (let i = 1; i <= 6; i++)
    assert.equal(tr.process(100 + i * 33, true), pose);
  assert.equal(tr.process(400, true), null);
});

test("optical outliers are bounded in both directions by face width", () => {
  const tiny = result();
  tiny.faceLandmarks[0][468].x = 0.495;
  tiny.faceLandmarks[0][473].x = 0.505;
  const huge = result();
  huge.faceLandmarks[0][468].x = 0.22;
  huge.faceLandmarks[0][473].x = 0.78;
  const a = tracker().solve(tiny, 100);
  const b = tracker().solve(huge, 100);
  assert.ok(a.scale >= 1.64 && a.scale <= 2.36, `tiny eye witness escaped envelope: ${a.scale}`);
  assert.ok(b.scale >= 1.64 && b.scale <= 2.36, `huge eye witness escaped envelope: ${b.scale}`);
  assert.equal(tracker().solve(result(), 100).quality.scaleConfidence, "high");
});

test("چرخش معمول برای دیدن نیم‌رخ، هشدار روبه‌رو تولید نمی‌کند", () => {
  const p = tracker().solve(result(0.6), 100);
  assert.notEqual(p.quality.hint, "frontal");
});

test("moderate motion follows within 1.5 mm and the shadow normal follows filtered rotation", () => {
  const tr = tracker();
  tr.solve(result(), 100);
  const turned = result(0.25);
  for (const lm of turned.faceLandmarks[0]) lm.x += 24 / 640;
  const raw = tracker().solve(turned, 133);
  const filtered = tr.solve(turned, 133);
  assert.ok(Math.abs(raw.x - filtered.x) <= 1.5 * raw.scale + 1e-5);
  assert.ok(Math.abs(filtered.quality.yaw - 0.25) < 0.05);
  assert.deepEqual(filtered.front, applyQ(filtered.q, [0, 0, 1]));
});

test("low FPS loss clears a stale pose and resets the previous face on reacquisition", () => {
  const tr = tracker();
  tr.video = { videoWidth: 640, videoHeight: 480, currentTime: 0 };
  tr.landmarker = { detectForVideo: () => result() };
  tr.process(100, true);
  tr.faceWLock = 165;
  tr._fitSeed = { pitch: 10, yaw: 10, roll: 10 };
  tr.landmarker.detectForVideo = () => ({ faceLandmarks: [] });
  assert.equal(tr.process(350, true), null);
  tr.landmarker.detectForVideo = () => result();
  const next = tr.process(410, true);
  assert.equal(next.faceWmm, 140);
  assert.equal(tr._fitSeed, null);
});

test("noisy 30 fps translation limits lag without amplifying motion at rest", (t) => {
  const face = JSON.parse(readFileSync(new URL("./fixtures/face3d/front.json", import.meta.url), "utf8"));
  const tr = tracker({ autoPd: true });
  tr.resize(face.W, face.H);
  const moving = [], still = [];
  let start;
  for (let i = 0; i < 75; i++) {
    const shift = i <= 40 ? 0.04 * Math.sin(i * Math.PI / 20) : 0;
    const noise = 0.00055 * Math.sin(i * 1.623);
    const points = face.landmarks.map(p => ({ ...p, x: p.x + shift + noise }));
    const pose = tr.solve({ faceLandmarks: [points] }, 1000 + i * 1000 / 30);
    if (!i) start = pose.x;
    const expected = shift * face.W * pose.camZ / (pose.camZ - pose.z);
    const error = (pose.x - start - expected) / pose.scale;
    if (i <= 40) moving.push(Math.abs(error));
    if (i >= 52) still.push(error);
  }
  const mean = moving.reduce((a, b) => a + b, 0) / moving.length;
  const peak = Math.max(...moving);
  const rms = Math.sqrt(still.reduce((a, b) => a + b * b, 0) / still.length);
  t.diagnostic(JSON.stringify({ mean, peak, rms }));
  assert.ok(mean < 1.35 && peak < 2 && rms < 0.04);
});

test("turning and looking sideways leave the frame pivot on the eye sockets", () => {
  const tr = tracker();
  for (const [i, yaw] of [0, 0.25, 0.5, 0.15, -0.25, -0.5, 0].entries()) {
    const data = result(yaw);
    for (const id of [468, 473]) data.faceLandmarks[0][id].x += 0.005;
    const p = tr.solve(data, 100 + 33 * i);
    const k = (p.camZ - p.z) / p.camZ;
    const depth = p.vgMm * p.scale;
    close((p.x - 320) * k - depth * p.front[0], 0);
    close((p.y - 240) * k + depth * p.front[1], -20);
    close(p.z, depth * p.front[2]);
  }
});

test("bridge centering needs several stable frames and resets with tracking", async () => {
  const {readFileSync} = await import("node:fs");
  const {W,H,landmarks} = JSON.parse(readFileSync(new URL("./fixtures/face3d/front.json",import.meta.url)));
  const tr = tracker();
  tr.resize(W,H);
  for(const i of [168,6,197]) landmarks[i].x += .003;
  const frame = {faceLandmarks:[landmarks]};
  for(let i=1;i<=4;i++) assert.equal(tr.solve(frame,i*33).bridgeMm,0);
  for(let i=5;i<=15;i++) tr.solve(frame,i*33);
  assert.ok(tr.pose.bridgeMm > 0.25 && tr.pose.bridgeMm <= 1);
  const previous = tr.pose.bridgeMm;
  landmarks[159] = landmarks[145];
  assert.equal(tr.solve(frame,16*33).bridgeMm,previous);
  tr.resetTracking();
  assert.equal(tr.solve(frame,17*33).bridgeMm,0);
});
