/* ============================================================
   HOLO ENGINE v2 — カスタマイズ可能なボクセル3Dホログラムアバター
   pixelfx (c) patch-gg, MIT — /vendor/pixelfx/
   機体8種 × カラー8色 × アイテム6種。
   足元のエフェクトは pixelfx をステータス別にリカラーして使用。
   ============================================================ */
import { createFrame, clearFrame, createFx, composite } from "./vendor/pixelfx/core/index.js";
import * as fxPad    from "./vendor/pixelfx/fx/scifi/teleporter-pad.js";
import * as fxHolo   from "./vendor/pixelfx/fx/scifi/hologram.js";
import * as fxRune   from "./vendor/pixelfx/fx/arcane/rune-circle.js";

/* ---------- パーソナルカラー(5段ランプ: 暗→明) ---------- */
export const COLORS = {
  cyan:    ["#0b2740", "#11507e", "#1c86c2", "#3fd1ff", "#aef4ff"],
  gold:    ["#2a1a05", "#6b400e", "#b2761a", "#ffc24d", "#fff3cf"],
  magenta: ["#2b0a2e", "#6e1573", "#b325bb", "#f05cff", "#ffc4ff"],
  green:   ["#06281a", "#0b5c3a", "#12a76a", "#3bffa4", "#c9ffe6"],
  red:     ["#2e0a0d", "#7a1420", "#c22433", "#ff5c6a", "#ffc9ce"],
  violet:  ["#140a2e", "#35157a", "#5c25c2", "#9a5cff", "#d9c9ff"],
  orange:  ["#2e1505", "#7a3a0e", "#c2661a", "#ff9c3f", "#ffe0c2"],
  white:   ["#1a2026", "#4a555e", "#8a98a3", "#d4dde4", "#ffffff"],
};

/* ---------- ステータス別エフェクト ---------- */
const JARVIS_CYAN = ["#04101e", "#0a2a44", "#11507e", "#1c86c2", "#2fb4e8", "#3fd1ff", "#aef4ff", "#ffffff"];
const JARVIS_GOLD = ["#1c1206", "#3a2408", "#7a4c12", "#b2761a", "#e09a2a", "#ffc24d", "#ffe9b0", "#ffffff"];
const JARVIS_DIM  = ["#080d18", "#101a2e", "#1b2c4e", "#2c4a7a", "#3c618f", "#4a74ad", "#7fa8d9", "#b9d4f2"];

const STYLES = {
  here:   { fx: fxPad,  pal: JARVIS_CYAN, light: 1,    spin: 0.55, walk: 0, ghost: 0, radar: 0, voxScale: 3, alpha: 1 },
  coming: { fx: null,   pal: JARVIS_GOLD, light: 0,    spin: 0.22, walk: 1, ghost: 0, radar: 1, voxScale: 2, alpha: 0.78 },
  maybe:  { fx: fxRune, pal: JARVIS_DIM,  light: 0.22, spin: 0.25, walk: 0, ghost: 1, radar: 0, voxScale: 2, alpha: 1 },
  empty:  { fx: fxHolo, pal: null,        light: 0.85 },
  pick:   { fx: null,   pal: null,        light: 1,    spin: 1.1,  walk: 0, ghost: 0, radar: 0, voxScale: 3, alpha: 1 },
};

/* ---------- ボクセルモデル(箱: [x0,x1, y0,y1, z0,z1, 色idx, part]) ----------
   part: 0=体 1=左脚 2=右脚 3=左腕 4=右腕 5=スウェイ(尻尾/旗/裾) 6=スピン(リング/ハロー)
   visor/core: 発光帯・コア([x0,x1,y0,y1]) / vz,cz: その前面z
   a: アイテム取付アンカー {top:頭頂y, hw:頭半幅, back:腰y, bz:背面z}
   lift/bobAmp: 浮遊 / spinK: 回転速度の個性 */
export const MODELS = {
  droid: {   // 標準ドロイド: バランス型
    body: [
      [-3, -2, 0, 6, -1, 1, 1, 1], [2, 3, 0, 6, -1, 1, 1, 2],
      [-3, 3, 7, 8, -1, 1, 1, 0], [-3, 3, 9, 14, -1, 2, 2, 0],
      [-6, -5, 8, 14, -1, 1, 1, 3], [5, 6, 8, 14, -1, 1, 1, 4],
      [-2, 2, 16, 20, -2, 2, 3, 0], [0, 0, 20, 22, 0, 0, 4, 0],
    ],
    visor: [-1, 1, 17, 19], core: [0, 0, 11, 13],
    a: { top: 22, hw: 2, back: 9, bz: -2 }, spinK: 1,
  },
  neko: {    // ネコ型: ちび体型・デカ頭・大きな耳・振れる尻尾
    body: [
      [-2, -1, 0, 4, -1, 1, 1, 1], [1, 2, 0, 4, -1, 1, 1, 2],
      [-2, 2, 5, 6, -1, 1, 1, 0], [-2, 2, 7, 11, -1, 1, 2, 0],
      [-4, -3, 6, 10, 0, 0, 1, 3], [3, 4, 6, 10, 0, 0, 1, 4],
      [-4, 4, 12, 19, -3, 3, 3, 0],                              // デカ頭
      [-4, -3, 19, 23, -1, 0, 3, 0], [3, 4, 19, 23, -1, 0, 3, 0],// 大きな三角耳
      [-3, -3, 20, 21, -1, 0, 1, 0], [3, 3, 20, 21, -1, 0, 1, 0],// 耳の内側
      [0, 1, 2, 3, -5, -3, 2, 5], [1, 2, 3, 5, -6, -5, 2, 5],    // 尻尾(スウェイ)
    ],
    visor: [-3, 3, 14, 16], core: [0, 0, 8, 10], vz: 3,
    a: { top: 23, hw: 4, back: 8, bz: -2 }, spinK: 1.3,
  },
  mecha: {   // 重装メカ: 超ワイド・巨大肩・小さい頭
    body: [
      [-4, -2, 0, 5, -2, 2, 1, 1], [2, 4, 0, 5, -2, 2, 1, 2],
      [-5, 5, 6, 13, -2, 2, 2, 0],
      [-9, -6, 11, 15, -2, 2, 1, 0], [6, 9, 11, 15, -2, 2, 1, 0],// 巨大肩アーマー
      [-8, -6, 5, 10, -1, 1, 1, 3], [6, 8, 5, 10, -1, 1, 1, 4],
      [-1, 1, 14, 16, -1, 1, 3, 0],                              // 小さい頭
      [-9, -9, 15, 17, 0, 0, 4, 0], [9, 9, 15, 17, 0, 0, 4, 0],  // 肩の発光スパイク
    ],
    visor: [-1, 1, 14, 15], core: [-1, 1, 8, 11], vz: 1,
    a: { top: 16, hw: 1, back: 8, bz: -3 }, spinK: 0.6,
  },
  drone: {   // ドローン: 球体コア+高速軌道リング、完全非ヒューマノイド
    body: [
      [-2, 2, 11, 16, -2, 2, 2, 0], [-3, 3, 12, 15, -3, 3, 2, 0],// 球体
      [-1, 1, 17, 17, -1, 1, 3, 0],
      [-1, 1, 7, 9, -1, 1, 1, 0], [0, 0, 5, 6, 0, 0, 4, 0],      // スラスタ
      [-6, -5, 13, 14, -1, 1, 4, 6], [5, 6, 13, 14, -1, 1, 4, 6],// 軌道リング(スピン)
      [-1, 1, 13, 14, -6, -5, 4, 6], [-1, 1, 13, 14, 5, 6, 4, 6],
    ],
    visor: [-1, 1, 13, 15], core: [0, 0, 12, 12], vz: 3, cz: 3,
    a: { top: 17, hw: 2, back: 12, bz: -3 }, lift: 8, bobAmp: 2.5, spinK: 1.6,
  },
  slim: {    // スリム: 異様に細長い・ロングアンテナ
    body: [
      [-2, -1, 0, 9, 0, 0, 1, 1], [1, 2, 0, 9, 0, 0, 1, 2],
      [-2, 2, 10, 11, 0, 0, 1, 0], [-2, 2, 12, 18, -1, 1, 2, 0],
      [-4, -4, 11, 18, 0, 0, 1, 3], [4, 4, 11, 18, 0, 0, 1, 4],
      [-1, 1, 20, 24, -1, 1, 3, 0], [0, 0, 24, 27, 0, 0, 4, 0],
    ],
    visor: [-1, 1, 21, 23], core: [0, 0, 14, 16], vz: 1, cz: 1,
    a: { top: 27, hw: 1, back: 13, bz: -1 }, spinK: 0.9,
  },
  titan: {   // タイタン: 巨人、全てがデカい
    body: [
      [-5, -2, 0, 7, -2, 2, 1, 1], [2, 5, 0, 7, -2, 2, 1, 2],
      [-6, 6, 8, 17, -2, 3, 2, 0],
      [-9, -7, 7, 16, -2, 2, 1, 3], [7, 9, 7, 16, -2, 2, 1, 4],
      [-3, 3, 18, 23, -2, 2, 3, 0],
      [-5, -4, 16, 18, -1, 1, 1, 0], [4, 5, 16, 18, -1, 1, 1, 0],// 首回りアーマー
    ],
    visor: [-2, 2, 19, 21], core: [-1, 1, 11, 14], vz: 2, cz: 3,
    a: { top: 23, hw: 3, back: 10, bz: -3 }, spinK: 0.45,
  },
  usagi: {   // ウサギ型: 長い垂直耳・ぴょこぴょこ跳ねる
    body: [
      [-2, -1, 0, 4, -1, 1, 1, 1], [1, 2, 0, 4, -1, 1, 1, 2],
      [-3, 3, 5, 11, -2, 2, 2, 0],
      [-5, -4, 6, 10, 0, 0, 1, 3], [4, 5, 6, 10, 0, 0, 1, 4],
      [-3, 3, 12, 17, -2, 2, 3, 0],
      [-2, -1, 17, 25, -1, 0, 3, 5], [1, 2, 17, 25, -1, 0, 3, 5],// 超ロング耳(スウェイ)
      [0, 0, 5, 6, -4, -3, 4, 0],                                // 丸い尻尾
    ],
    visor: [-2, 2, 13, 15], core: [0, 0, 7, 9],
    a: { top: 25, hw: 3, back: 7, bz: -2 }, bobAmp: 1.8, spinK: 1.2,
  },
  ghost: {   // ゴースト型: 脚なし・揺れる裾・ふわふわ
    body: [
      [-4, 4, 2, 4, -3, 3, 1, 5], [-3, -2, 0, 2, -2, 2, 1, 5],   // 揺れる裾
      [1, 2, 0, 2, -2, 2, 1, 5], [-1, 0, 1, 2, -2, 2, 1, 5],
      [-3, 3, 5, 12, -2, 2, 2, 0],
      [-5, -4, 7, 10, -1, 1, 1, 3], [4, 5, 7, 10, -1, 1, 1, 4],
      [-3, 3, 13, 18, -2, 2, 3, 0],
    ],
    visor: [-2, 2, 14, 16], core: [0, 0, 8, 11],
    a: { top: 18, hw: 3, back: 8, bz: -2 }, lift: 4, bobAmp: 2, spinK: 0.8,
  },
};

/* ---------- アイテム(アンカー a を受けて箱を返す) ---------- */
export const ITEMS = {
  none:    () => [],
  halo:    (a) => { const y = a.top + 2; return [                 // 天使の輪(スピン)
    [-1, 1, y, y, 3, 4, 4, 6], [-1, 1, y, y, -4, -3, 4, 6],
    [3, 4, y, y, -1, 1, 4, 6], [-4, -3, y, y, -1, 1, 4, 6]]; },
  hat:     (a) => { const y = a.top, w = a.hw + 1, c = Math.max(1, a.hw - 1); return [  // シルクハット
    [-w, w, y + 1, y + 1, -w, w, 0, 0],
    [-c, c, y + 2, y + 5, -c, c, 0, 0],
    [-c, c, y + 2, y + 2, -c, c, 3, 0]]; },
  jet:     (a) => [                                                // ジェットパック
    [-3, -1, a.back, a.back + 5, a.bz - 1, a.bz, 1, 0],
    [1, 3, a.back, a.back + 5, a.bz - 1, a.bz, 1, 0],
    [-3, -1, a.back - 1, a.back - 1, a.bz - 1, a.bz, 4, 0],
    [1, 3, a.back - 1, a.back - 1, a.bz - 1, a.bz, 4, 0]],
  sword:   (a) => [                                                // 背中の光刃
    [3, 3, a.back + 1, a.back + 12, a.bz, a.bz, 4, 0],
    [2, 4, a.back + 2, a.back + 2, a.bz, a.bz, 1, 0]],
  flag:    (a) => [                                                // 旗(布はスウェイ)
    [4, 4, a.back, a.top + 7, a.bz, a.bz, 1, 0],
    [5, 8, a.top + 3, a.top + 6, a.bz, a.bz, 3, 5]],
};

function hex2n(h) { const n = parseInt(h.slice(1), 16); return (n >> 16 & 255) | (n >> 8 & 255) << 8 | (n & 255) << 16; }

/* ボクセルアバターをフレームに直描き(0xAABBGGRR) */
function drawVoxel(frame, t, style, seed, cx, cy, modelId, colorId, itemId) {
  const M = MODELS[modelId] || MODELS.droid;
  const ramp = (COLORS[colorId] || COLORS.cyan).map(hex2n);
  const boxes = M.body.concat((ITEMS[itemId] || ITEMS.none)(M.a));
  const S = style.voxScale || 3;
  const th = t * (style.spin * (M.spinK || 1)) + seed * 0.7;
  const cos = Math.cos(th), sin = Math.sin(th);
  const th6 = th + t * 2.4;                                   // スピンパーツは高速回転
  const cos6 = Math.cos(th6), sin6 = Math.sin(th6);
  const sway = Math.sin(t * 2.8 + seed) * 1.4;                // スウェイパーツの揺れ
  const bob = Math.sin(t * 1.7 + seed) * 1.5 * (M.bobAmp || 1) + (M.lift || 0);
  const wph = t * 5.2;
  const W = frame.w, C = frame.color, L = frame.light;
  const VISOR = M.visor, CORE = M.core, vzF = M.vz ?? 2, czF = M.cz ?? 2;

  let ga = style.alpha ?? 1;
  if (style.ghost) {
    if (reducedMotion.matches) {
      ga = 0.5;
    } else {
      const fl = Math.sin(t * 2.3 + seed) * Math.sin(t * 5.1);
      ga = fl > 0.88 ? 0.14 : 0.5;
    }
  }

  /* 控えめな足元レーダーマーカー(後で行く用: ワープホール廃止・1px点線リングのみ) */
  if (style.radar) {
    const ringCol = hex2n("#ffc24d");
    const steps = 14;
    const rot = reducedMotion.matches ? 0 : t * 0.8;
    for (let k = 0; k < steps; k++) {
      const ang = (k / steps) * Math.PI * 2 + rot;
      const rx = Math.round(cx + Math.cos(ang) * 14);
      const ry = Math.round(cy + 1 + Math.sin(ang) * 3.5);
      if (rx >= 0 && rx < W && ry >= 0 && ry < frame.h) {
        const ra = k % 2 === 0 ? 150 : 80;
        C[ry * W + rx] = (ra << 24 | ringCol) >>> 0;
      }
    }
  }

  const vox = [];
  for (const [x0, x1, y0, y1, z0, z1, ci, part] of boxes) {
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
      let vx = x, vz = z, vy = y;
      if (style.walk) {
        const sw = Math.sin(wph) * 1.6;
        if (part === 1) vz += sw * (y < 4 ? 1 : 0.5);
        if (part === 2) vz -= sw * (y < 4 ? 1 : 0.5);
        if (part === 3) vz -= sw * 1.2;
        if (part === 4) vz += sw * 1.2;
      }
      if (part === 5) vx += sway * ((y - y0) / Math.max(1, y1 - y0) * 0.8 + 0.2);
      const c6 = part === 6;
      const X = c6 ? vx * cos6 - vz * sin6 : vx * cos - vz * sin;
      const Z = c6 ? vx * sin6 + vz * cos6 : vx * sin + vz * cos;
      let c = ci;
      if (part === 0 && y >= VISOR[2] && y <= VISOR[3] && x >= VISOR[0] && x <= VISOR[1] && z === vzF) c = 4;
      const core = part === 0 && x >= CORE[0] && x <= CORE[1] && y >= CORE[2] && y <= CORE[3] && z === czF;
      vox.push([X, vy, Z, c, core || c6]);
    }
  }
  vox.sort((a, b) => a[2] - b[2]);

  const zMax = 6;
  for (const [X, y, Z, ci, glow] of vox) {
    let idx = ci + (Z > zMax * 0.35 ? 1 : Z < -zMax * 0.35 ? -1 : 0) - (Math.abs(X) > 4.5 ? 1 : 0);
    idx = Math.max(0, Math.min(4, idx));
    const col = glow && ci === 4 ? 0xffffff : ramp[idx];
    const sx = Math.round(cx + X * S - S / 2);
    const sy = Math.round(cy - y * S - bob + Z * 0.35);
    for (let dy = 0; dy < S; dy++) for (let dx = 0; dx < S; dx++) {
      const px = sx + dx, py = sy + dy;
      if (px < 0 || py < 0 || px >= W || py >= frame.h) continue;
      let a = (py % 3 === 0) ? 150 : 255;
      a = Math.round(a * ga);
      if (a < 10) continue;
      const i = py * W + px;
      C[i] = (a << 24 | col) >>> 0;
      if (glow || ci === 4) L[i] = ramp[3];
    }
  }
  for (let dx = -7; dx <= 7; dx++) {
    const px = Math.round(cx + dx), py = Math.round(cy + 1);
    if (px >= 0 && px < W && py < frame.h && Math.abs(dx) < 8 - (t * 40 % 2))
      L[py * W + px] = ramp[1];
  }
}

/* ---------- エンジン本体 ---------- */
const instances = new Map();
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const FRAME_MS = 1000 / 30;
let rafId = 0;
let lastFrameMs = 0;
let engineClock = 0;

function makeInstance(canvas) {
  const kind = canvas.dataset.holo || "here";
  const style = STYLES[kind] || STYLES.here;
  const w = canvas.width, h = canvas.height;
  const frame = createFrame(w, h);
  const img = new ImageData(w, h);
  const seed = (parseInt(canvas.dataset.seed || "0", 10) % 97) / 7;
  const fx = style.fx ? createFx(style.fx, {
    x: Math.floor(w / 2) + (style.fxdx || 0), y: h - (kind === "empty" ? 12 : 8),
    ...(style.pal ? { palette: style.pal } : {}),
    light: style.light, seed: Math.floor(seed * 13) + 3,
  }) : null;
  if (fx && engineClock > 0 && !reducedMotion.matches) {
    fx.update(engineClock);
  }
  return { canvas, ctx: canvas.getContext("2d"), frame, img, fx, style, seed, kind,
           model: canvas.dataset.model || "droid",
           color: canvas.dataset.color || "cyan",
           item:  canvas.dataset.item  || "none",
           staticRendered: false };
}

function renderInstance(inst, dt, tOverride) {
  const { frame, img, fx, style, ctx } = inst;
  clearFrame(frame);
  if (fx) { fx.update(dt); fx.draw(frame, "back"); fx.draw(frame, "front"); }
  if (inst.kind !== "empty") {
    const t = tOverride !== undefined ? tOverride : (engineClock + inst.seed * 3);
    drawVoxel(frame, t, style, inst.seed,
              Math.floor(frame.w / 2) + (style.avdx || 0), frame.h - 10,
              inst.model, inst.color, inst.item);
  }
  composite(frame, img.data, null);
  ctx.putImageData(img, 0, 0);
}

function stopLoop() {
  if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
}

function tick(nowMs) {
  rafId = 0;
  if (document.hidden || reducedMotion.matches) return;
  if (!lastFrameMs || nowMs - lastFrameMs >= FRAME_MS * 0.9) {
    lastFrameMs = nowMs;
    const dt = 1 / 30;
    engineClock += dt;
    for (const [cv, inst] of instances) {
      if (!cv.isConnected) { instances.delete(cv); continue; }
      renderInstance(inst, dt);
    }
  }
  if (instances.size === 0) return;
  rafId = requestAnimationFrame(tick);
}

const HOLO = {
  sync() {
    document.querySelectorAll("canvas.holoav").forEach((cv) => {
      const nextKind  = cv.dataset.holo  || "here";
      const nextModel = cv.dataset.model || "droid";
      const nextColor = cv.dataset.color || "cyan";
      const nextItem  = cv.dataset.item  || "none";
      const inst = instances.get(cv);
      if (inst && inst.kind !== nextKind) {
        instances.delete(cv);
      } else if (inst && (inst.model !== nextModel || inst.color !== nextColor || inst.item !== nextItem)) {
        inst.model = nextModel;
        inst.color = nextColor;
        inst.item  = nextItem;
        inst.staticRendered = false;
      }
      if (!instances.has(cv)) instances.set(cv, makeInstance(cv));
    });
    for (const cv of instances.keys()) if (!cv.isConnected) instances.delete(cv);

    if (reducedMotion.matches) {
      stopLoop();
      for (const inst of instances.values()) {
        if (!inst.staticRendered) {
          const fxDt = inst.fx && !inst.fxPrimed ? 0.5 : 0;
          inst.fxPrimed = true;
          renderInstance(inst, fxDt, 0.5 + inst.seed * 0.4);
          inst.staticRendered = true;
        }
      }
      return;
    }

    if (!rafId && instances.size > 0 && !document.hidden) {
      lastFrameMs = 0;
      rafId = requestAnimationFrame(tick);
    }
  },
};
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopLoop();
  else HOLO.sync();
});
if (reducedMotion.addEventListener) {
  reducedMotion.addEventListener("change", () => HOLO.sync());
}
window.HOLO = HOLO;
HOLO.sync();
