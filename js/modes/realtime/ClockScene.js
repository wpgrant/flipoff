import {
  HandPainter,
  MINUTE_LENGTH,
  HOUR_LENGTH
} from './paintedHands.js?v=20261226a';

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

const OVERSCAN = 1.08;
const LAYER_SIZE = 448;
const DYNAMIC_PIXEL_BUDGETS = [2200000, 1300000, 900000];
const FRAME_INTERVALS = [1000 / 30, 1000 / 30, 1000 / 22];

const SIT_TORSO_DROP = 0.12;
const READY_LEFT = { x: -0.185, y: 0.56 };
const READY_RIGHT = { x: 0.185, y: 0.56 };
const POLE_X = 0.45;

const TICK_MINUTES = Array.from({ length: 60 }, (_, index) => index);
const IDLE_MOVES = [
  'stare', 'sit', 'hide', 'stretch', 'scratch', 'pace', 'trip',
  'yawn', 'wave', 'shrug', 'dust', 'watch'
];
const MIN_BEATS_PER_MINUTE = 1;
const MAX_BEATS_PER_MINUTE = 4;
const IDLE_END_BUFFER = 1.3;
const MIN_IDLE_GAP = 0.45;
const MIN_TAIL_GAP = 0.8;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function easeInOutCubic(t) {
  return t < 0.5
    ? 4 * t * t * t
    : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeInOutSine(t) {
  return -(Math.cos(Math.PI * t) - 1) / 2;
}

function linear(t) {
  return t;
}

function easeInCubic(t) {
  return t * t * t;
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function hashString(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function createRng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(items, rng) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function pointOnRay(angle, radius) {
  return {
    x: Math.sin(angle) * radius,
    y: -Math.cos(angle) * radius
  };
}

function roundRectPath(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function strokeSegment(ctx, from, to, width, color) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();
}

function copyPoint(point) {
  return { x: point.x, y: point.y };
}

/**
 * Canvas rendering for the Real Time clock.
 *
 * The dial is drawn in a normalized coordinate system where the clock face
 * has radius 1 and the pivot sits at (0, 0). Everything behind the frosted
 * glass is rendered to a smaller offscreen canvas and blurred when composited,
 * while the ticks and painted hands stay crisp on the glass.
 */
export class ClockScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.canvas.classList.add('rt-canvas-dynamic');
    this.ctx = canvas.getContext('2d');

    // The clock face is static apart from the performer and hands, so it lives
    // on its own canvas and is only repainted when the viewport changes.
    this.staticCanvas = document.createElement('canvas');
    this.staticCanvas.className = 'rt-canvas rt-canvas-static';
    this.staticCanvas.setAttribute('aria-hidden', 'true');
    if (canvas.parentNode) canvas.parentNode.insertBefore(this.staticCanvas, canvas);
    this.staticCtx = this.staticCanvas.getContext('2d');

    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.staticDpr = 1;
    this.layout = null;

    this._lastFrame = null;
    this._live = null;
    this._raf = null;
    this._idleTimer = null;

    this._back = this._createLayer();
    this._blur = this._createLayer();
    this._grain = this._createGrain();
    this.painter = new HandPainter();
    this._layerScale = LAYER_SIZE / (2 * OVERSCAN);

    // Start modestly on low-end tablets; adaptive quality can lower it further
    // if frames still run slow.
    const cores = navigator.hardwareConcurrency || 4;
    const memory = navigator.deviceMemory || 4;
    this._qualityTier = (cores <= 4 || memory <= 2) ? 1 : 0;
    this._minFrameMs = FRAME_INTERVALS[this._qualityTier];
    this._lastPaintAt = -Infinity;
    this._costSum = 0;
    this._costCount = 0;
    this._elbowMemory = {};
  }

  _createLayer() {
    const canvas = document.createElement('canvas');
    canvas.width = LAYER_SIZE;
    canvas.height = LAYER_SIZE;
    return { canvas, ctx: canvas.getContext('2d') };
  }

  _createGrain() {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');
    const image = ctx.createImageData(canvas.width, canvas.height);
    const data = image.data;

    for (let i = 0; i < data.length; i += 4) {
      const bright = Math.random() > 0.5;
      const value = bright ? 255 : 0;
      data[i] = value;
      data[i + 1] = value;
      data[i + 2] = value;
      data[i + 3] = Math.floor(Math.random() * (bright ? 20 : 14));
    }

    ctx.putImageData(image, 0, 0);
    return canvas;
  }

  resize(force = false) {
    const host = this.staticCanvas.parentElement || this.canvas;
    const rect = host.getBoundingClientRect();
    const width = Math.round(rect.width);
    const height = Math.round(rect.height);
    if (!width || !height) return;

    const shortSide = Math.min(width, height);
    const radius = Math.max(24, shortSide * 0.47);
    const tier = this._qualityTier;
    const rawDpr = window.devicePixelRatio || 1;
    const dynamicArea = Math.pow(2 * radius, 2);
    const pixelCap = Math.sqrt(DYNAMIC_PIXEL_BUDGETS[tier] / dynamicArea);
    const maxDpr = tier === 0 ? 3 : 2.5;
    const dpr = Math.max(1, Math.min(rawDpr, maxDpr, pixelCap));
    const staticDpr = 1;

    if (
      !force
      && width === this.width
      && height === this.height
      && dpr === this.dpr
      && staticDpr === this.staticDpr
    ) {
      return;
    }

    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.staticDpr = staticDpr;
    this._minFrameMs = FRAME_INTERVALS[tier];
    this._computeLayout();

    const { cx, cy, radius: R } = this.layout;

    // Static backdrop, housing, glass, grain and ticks: full viewport, 1x.
    this.staticCanvas.width = Math.max(1, Math.round(width * staticDpr));
    this.staticCanvas.height = Math.max(1, Math.round(height * staticDpr));
    this._renderStatic();

    // Dynamic canvas: only the dial square, so each animation frame touches far
    // fewer pixels than repainting the whole viewport.
    const side = 2 * R;
    this.canvas.width = Math.max(1, Math.round(side * dpr));
    this.canvas.height = Math.max(1, Math.round(side * dpr));
    this.canvas.style.left = `${cx - R}px`;
    this.canvas.style.top = `${cy - R}px`;
    this.canvas.style.width = `${side}px`;
    this.canvas.style.height = `${side}px`;

    if (this._lastFrame) {
      this._render(this._lastFrame);
    } else {
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    }
  }

  _computeLayout() {
    const width = this.width;
    const height = this.height;
    const shortSide = Math.min(width, height);
    // Fill the available short edge with the dial on every aspect ratio, then
    // anchor the service door to the viewport corner instead of a fixed box.
    const radius = Math.max(24, shortSide * 0.47);
    const cx = width / 2;
    const cy = height / 2;
    const margin = Math.max(10, shortSide * 0.028);
    const doorW = radius * 0.25;
    const doorH = radius * 0.235;

    this.layout = {
      width,
      height,
      cx,
      cy,
      radius,
      door: {
        x: width - margin - doorW,
        y: height - margin - doorH,
        w: doorW,
        h: doorH
      }
    };
  }

  /* ---------------------------------------------------------------------- */
  /* Performance controller                                                 */
  /* ---------------------------------------------------------------------- */

  /**
   * Jump to whatever the performer should be doing at this minute and second,
   * then schedule any remaining idle routines in the minute.
   */
  showMoment(clockTime, { schedule = true } = {}) {
    this._clearLive();
    this._elbowMemory = {};
    const plan = this._buildMinutePlan(clockTime);

    if (!schedule) {
      this._drawFrame(this._minuteFrameAt(plan, plan.work.duration));
      return;
    }

    const rawT = clamp(clockTime.second ?? 0, 0, 59.999);
    let snapshotT = rawT;
    let afterT = rawT;

    if (rawT < plan.work.duration) {
      snapshotT = plan.work.duration;
      afterT = plan.work.duration;
    } else {
      const active = plan.idle.segments.find(
        (segment) => rawT >= segment.start && rawT < segment.end
      );
      if (active) {
        snapshotT = active.end;
        afterT = active.end;
      }
    }

    this._live = { plan, minuteStartPerf: performance.now() - rawT * 1000 };
    this._drawFrame(this._minuteFrameAt(plan, snapshotT));
    this._scheduleNextIdle(plan, afterT);
  }

  /** Start a new minute, already elapsedMs past the boundary. */
  playMinute(clockTime, elapsedMs = 0) {
    this._clearLive();
    this._elbowMemory = {};
    const plan = this._buildMinutePlan(clockTime);
    const elapsed = Math.max(0, elapsedMs);
    const live = { plan, minuteStartPerf: performance.now() - elapsed };
    this._live = live;

    if (elapsed < plan.work.duration * 1000) {
      this._runWork(live);
    } else {
      const t = elapsed / 1000;
      this._drawFrame(this._minuteFrameAt(plan, t));
      this._scheduleNextIdle(plan, t);
    }
  }

  destroy() {
    this._clearLive();
    this._lastFrame = null;
    // Release the backing stores promptly when switching modes on low-memory
    // tablets instead of waiting for garbage collection.
    this.canvas.width = 0;
    this.canvas.height = 0;
    this.staticCanvas.width = 0;
    this.staticCanvas.height = 0;
  }

  _clearLive() {
    if (this._raf) {
      cancelAnimationFrame(this._raf);
      this._raf = null;
    }
    if (this._idleTimer) {
      clearTimeout(this._idleTimer);
      this._idleTimer = null;
    }
    this._live = null;
  }

  _drawFrame(frame) {
    this._lastFrame = frame;
    if (!this.layout) return;
    const started = performance.now();
    this._render(frame);
    if (this._live) this._noteRenderCost(performance.now() - started);
  }

  _noteRenderCost(ms) {
    this._costSum += ms;
    this._costCount++;
    if (this._costCount < 10) return;

    const average = this._costSum / this._costCount;
    this._costSum = 0;
    this._costCount = 0;
    if (average > 22 && this._qualityTier < DYNAMIC_PIXEL_BUDGETS.length - 1) {
      this._qualityTier++;
      this.resize(true);
    }
  }

  _runWork(live) {
    this._lastPaintAt = -Infinity;
    const tick = (now) => {
      if (this._live !== live) return;
      const t = (now - live.minuteStartPerf) / 1000;
      const duration = live.plan.work.duration;
      if (t >= duration) {
        this._raf = null;
        this._drawFrame(this._minuteFrameAt(live.plan, duration));
        this._scheduleNextIdle(live.plan, duration);
        return;
      }
      if (now - this._lastPaintAt >= this._minFrameMs) {
        this._lastPaintAt = now;
        this._drawFrame(this._minuteFrameAt(live.plan, Math.max(0, t)));
      }
      this._raf = requestAnimationFrame(tick);
    };
    this._raf = requestAnimationFrame(tick);
  }

  _scheduleNextIdle(plan, afterT) {
    if (!this._live) return;
    const next = plan.idle.segments.find((segment) => segment.end > afterT + 0.0005);
    if (!next) return;
    const elapsedMs = performance.now() - this._live.minuteStartPerf;
    const delay = Math.max(0, next.start * 1000 - elapsedMs);
    this._idleTimer = setTimeout(() => {
      this._idleTimer = null;
      this._runIdleSegment(next);
    }, delay);
  }

  _runIdleSegment(segment) {
    const live = this._live;
    if (!live) return;
    const nowT = (performance.now() - live.minuteStartPerf) / 1000;
    if (nowT >= segment.end) {
      this._drawFrame(this._minuteFrameAt(live.plan, segment.end));
      this._scheduleNextIdle(live.plan, segment.end);
      return;
    }

    this._lastPaintAt = -Infinity;
    const tick = (now) => {
      if (this._live !== live) return;
      const t = (now - live.minuteStartPerf) / 1000;
      if (t >= segment.end) {
        this._raf = null;
        this._drawFrame(this._minuteFrameAt(live.plan, segment.end));
        this._scheduleNextIdle(live.plan, segment.end);
        return;
      }
      if (now - this._lastPaintAt >= this._minFrameMs) {
        this._lastPaintAt = now;
        this._drawFrame(this._minuteFrameAt(live.plan, Math.max(t, segment.start)));
      }
      this._raf = requestAnimationFrame(tick);
    };
    this._raf = requestAnimationFrame(tick);
  }

  /* ---------------------------------------------------------------------- */
  /* Minute plans                                                           */
  /* ---------------------------------------------------------------------- */

  _readyPose() {
    return {
      shiftX: 0,
      leanX: 0,
      sit: 0,
      stool: 0,
      stride: 0,
      drop: 0,
      headTilt: 0,
      left: copyPoint(READY_LEFT),
      right: copyPoint(READY_RIGHT),
      leftTool: 1,
      rightTool: 1,
      wobbleL: 0,
      wobbleR: 0
    };
  }

  _copyPose(pose) {
    return {
      ...pose,
      left: copyPoint(pose.left),
      right: copyPoint(pose.right)
    };
  }

  _lerpPose(a, b, t) {
    return {
      shiftX: lerp(a.shiftX, b.shiftX, t),
      leanX: lerp(a.leanX, b.leanX, t),
      sit: lerp(a.sit, b.sit, t),
      stool: lerp(a.stool, b.stool, t),
      stride: lerp(a.stride, b.stride, t),
      drop: lerp(a.drop, b.drop, t),
      headTilt: lerp(a.headTilt, b.headTilt, t),
      left: { x: lerp(a.left.x, b.left.x, t), y: lerp(a.left.y, b.left.y, t) },
      right: { x: lerp(a.right.x, b.right.x, t), y: lerp(a.right.y, b.right.y, t) },
      leftTool: lerp(a.leftTool, b.leftTool, t),
      rightTool: lerp(a.rightTool, b.rightTool, t),
      wobbleL: 0,
      wobbleR: 0
    };
  }

  _boundedX(x) {
    return clamp(x, -0.25, 0.25);
  }

  _starePose(anchorX, side) {
    const pose = this._readyPose();
    const shiftX = this._boundedX(anchorX + side * 0.02);
    pose.shiftX = shiftX;
    pose.headTilt = -(Math.sign(shiftX) || side) * 0.18;
    pose.left = { x: shiftX - 0.165, y: 0.235 };
    pose.right = { x: shiftX + 0.165, y: 0.235 };
    pose.leftTool = 0;
    pose.rightTool = 0;
    return pose;
  }

  _sitPose(anchorX) {
    const pose = this._readyPose();
    const shiftX = this._boundedX(anchorX);
    pose.shiftX = shiftX;
    pose.sit = 1;
    pose.stool = 1;
    pose.headTilt = 0.04;
    pose.left = { x: shiftX - 0.16, y: 0.70 };
    pose.right = { x: shiftX + 0.16, y: 0.70 };
    pose.leftTool = 0;
    pose.rightTool = 0;
    return pose;
  }

  _hidePose(anchorX) {
    const pose = this._readyPose();
    const drop = 1.38;
    const shiftX = this._boundedX(anchorX);
    pose.shiftX = shiftX;
    pose.drop = drop;
    pose.left = { x: shiftX - 0.185, y: 0.56 + drop };
    pose.right = { x: shiftX + 0.185, y: 0.56 + drop };
    pose.leftTool = 0;
    pose.rightTool = 0;
    return pose;
  }

  _stretchPose(anchorX) {
    const pose = this._readyPose();
    const shiftX = this._boundedX(anchorX);
    pose.shiftX = shiftX;
    pose.drop = -0.04;
    pose.headTilt = 0.03;
    pose.left = { x: shiftX - 0.105, y: -0.36 };
    pose.right = { x: shiftX + 0.105, y: -0.36 };
    pose.leftTool = 0;
    pose.rightTool = 0;
    return pose;
  }

  _scratchPose(anchorX, side) {
    const pose = this._readyPose();
    const shiftX = this._boundedX(anchorX);
    pose.shiftX = shiftX;
    pose.leanX = side * 0.02;
    pose.headTilt = -side * 0.05;
    pose.left = { x: shiftX - 0.165, y: 0.235 };
    pose.right = { x: shiftX + 0.06, y: -0.315 };
    pose.leftTool = 0;
    pose.rightTool = 0;
    return pose;
  }

  _walkPose(x) {
    const pose = this._readyPose();
    pose.shiftX = x;
    pose.left = { x: x - 0.18, y: 0.56 };
    pose.right = { x: x + 0.18, y: 0.56 };
    pose.leftTool = 0;
    pose.rightTool = 0;
    return pose;
  }

  _yawnPose(anchorX, side) {
    const pose = this._readyPose();
    const shiftX = this._boundedX(anchorX);
    pose.shiftX = shiftX;
    pose.drop = -0.015;
    pose.headTilt = side * 0.07;
    pose.left = { x: shiftX - 0.27, y: -0.04 };
    pose.right = { x: shiftX + 0.02, y: -0.155 };
    pose.leftTool = 0;
    pose.rightTool = 0;
    return pose;
  }

  _wavePose(anchorX, side) {
    const pose = this._readyPose();
    const shiftX = this._boundedX(anchorX);
    pose.shiftX = shiftX;
    pose.headTilt = -side * 0.04;
    pose.left = { x: shiftX - 0.18, y: 0.56 };
    pose.right = { x: shiftX + 0.20, y: -0.28 };
    pose.leftTool = 0;
    pose.rightTool = 0;
    return pose;
  }

  _shrugPose(anchorX) {
    const pose = this._readyPose();
    const shiftX = this._boundedX(anchorX);
    pose.shiftX = shiftX;
    pose.drop = -0.02;
    pose.left = { x: shiftX - 0.34, y: 0.12 };
    pose.right = { x: shiftX + 0.34, y: 0.12 };
    pose.leftTool = 0;
    pose.rightTool = 0;
    return pose;
  }

  _dustPose(anchorX, side) {
    const pose = this._readyPose();
    const shiftX = this._boundedX(anchorX);
    pose.shiftX = shiftX;
    pose.headTilt = 0.10;
    pose.drop = 0.005;
    pose.left = { x: shiftX - 0.085, y: 0.10 };
    pose.right = { x: shiftX + 0.09, y: 0.27 };
    pose.leftTool = 0;
    pose.rightTool = 0;
    return pose;
  }

  _watchPose(anchorX, side) {
    const pose = this._readyPose();
    const shiftX = this._boundedX(anchorX);
    pose.shiftX = shiftX;
    pose.headTilt = side * 0.10;
    pose.left = { x: shiftX - 0.055, y: 0.0 };
    pose.right = { x: shiftX + 0.055, y: 0.07 };
    pose.leftTool = 0;
    pose.rightTool = 0;
    return pose;
  }

  _restPose(x, rng) {
    const pose = this._readyPose();
    const shiftX = this._boundedX(x);
    pose.shiftX = shiftX;
    pose.leftTool = 0;
    pose.rightTool = 0;
    pose.left = { x: shiftX - 0.18, y: 0.56 };
    pose.right = { x: shiftX + 0.18, y: 0.56 };

    const style = rng();
    if (style < 0.32) {
      pose.left = { x: shiftX - 0.165, y: 0.235 };
      pose.right = { x: shiftX + 0.165, y: 0.235 };
      pose.headTilt = -(Math.sign(shiftX) || 1) * (0.05 + rng() * 0.08);
    } else if (style < 0.52) {
      pose.left = { x: shiftX - 0.165, y: 0.235 };
      pose.headTilt = (rng() - 0.5) * 0.14;
    } else {
      pose.headTilt = (rng() - 0.5) * 0.14;
      pose.leanX = (rng() - 0.5) * 0.05;
    }
    return pose;
  }

  _buildMinutePlan(clockTime) {
    const work = this._buildWork(clockTime);
    const idle = this._buildIdle(clockTime, work.duration);
    return { clockTime, work, idle };
  }

  _buildIdle(clockTime, workDuration) {
    const seed = hashString(
      `${clockTime.dayKey ?? 0}:${clockTime.hour}:${clockTime.minute}`
    );
    const metaRng = createRng(hashString(`${seed}:schedule`));
    const count = MIN_BEATS_PER_MINUTE
      + Math.floor(metaRng() * (MAX_BEATS_PER_MINUTE - MIN_BEATS_PER_MINUTE + 1));
    const order = shuffle(IDLE_MOVES, metaRng).slice(0, count);

    // Build each routine relative to time 0, carrying his ending pose into the
    // next routine. Only the final routine returns to the ready pose.
    const drafts = [];
    const beats = [];
    let currentPose = this._readyPose();

    for (let i = 0; i < count; i++) {
      const type = order[i];
      const isLast = i === count - 1;
      const beatRng = createRng(hashString(`${seed}:beat:${i}:${type}`));
      const anchorX = this._boundedX(currentPose.shiftX);
      let exitPose;
      if (isLast) {
        exitPose = this._readyPose();
      } else {
        const restX = this._boundedX(anchorX + (beatRng() - 0.5) * 0.26);
        exitPose = this._restPose(restX, beatRng);
      }

      const builder = this._makeBeatBuilder([], 0, currentPose);
      this._buildBeat(builder, type, beatRng, { anchorX, exitPose });
      drafts.push({
        type,
        segments: builder.segments,
        duration: builder.cursor
      });
      beats.push(type);
      currentPose = exitPose;
    }

    // Spread the routines across the rest of the minute. Natural durations are
    // on the slow side; if four long routines would overrun the minute they are
    // uniformly sped up just enough. Remaining time becomes pauses before and
    // between routines, including pauses at whatever spot the last one left.
    const idleStart = workDuration + 0.35;
    const idleEnd = 60 - IDLE_END_BUFFER;
    const window = idleEnd - idleStart;
    const totalNatural = drafts.reduce((sum, draft) => sum + draft.duration, 0);
    const minGaps = MIN_IDLE_GAP * count + MIN_TAIL_GAP;
    let tempo = 1;
    if (totalNatural + minGaps > window) {
      tempo = Math.max(0.5, (window - minGaps) / totalNatural);
    }
    const totalDuration = totalNatural * tempo;
    const slack = Math.max(0, window - totalDuration - minGaps);

    const tailExtra = slack * (0.15 + metaRng() * 0.3);
    const remainingExtra = slack - tailExtra;
    const weights = Array.from({ length: count }, () => 0.4 + metaRng() * 1.0);
    const weightSum = weights.reduce((sum, value) => sum + value, 0);
    const gaps = weights.map((weight) => (
      MIN_IDLE_GAP + remainingExtra * (weight / weightSum)
    ));
    gaps.push(MIN_TAIL_GAP + tailExtra);

    const segments = [];
    let cursor = idleStart + gaps[0];
    for (let i = 0; i < drafts.length; i++) {
      segments.push(...this._placeSegments(drafts[i].segments, cursor, tempo));
      cursor += drafts[i].duration * tempo;
      if (i < drafts.length - 1) cursor += gaps[i + 1];
    }

    return {
      segments,
      beats,
      gaps,
      tempo,
      idleStart,
      idleEnd
    };
  }

  _placeSegments(segments, startTime, tempo) {
    return segments.map((segment) => ({
      ...segment,
      start: startTime + segment.start * tempo,
      end: startTime + segment.end * tempo,
      sample: (t) => segment.sample((t - startTime) / tempo)
    }));
  }

  _makeBeatBuilder(segments, cursor, startPose) {
    const scene = this;
    const state = {
      segments: [...segments],
      cursor,
      current: scene._copyPose(startPose)
    };

    const api = {
      get segments() {
        return state.segments;
      },
      get cursor() {
        return state.cursor;
      },
      get current() {
        return state.current;
      },
      move(duration, toPose, type = 'move', ease = easeInOutCubic) {
        const from = scene._copyPose(state.current);
        const to = scene._copyPose(toPose);
        const start = state.cursor;
        const end = start + duration;
        state.segments.push({
          kind: 'move',
          type,
          start,
          end,
          from,
          to,
          sample: (t) => scene._lerpPose(
            from,
            to,
            ease(clamp((t - start) / duration, 0, 1))
          )
        });
        state.cursor = end;
        state.current = scene._copyPose(to);
        return api;
      },
      hold(duration) {
        state.cursor += duration;
        return api;
      },
      action(duration, type, sample, endPose) {
        const start = state.cursor;
        const end = start + duration;
        const from = scene._copyPose(state.current);
        const to = scene._copyPose(endPose);
        state.segments.push({
          kind: 'action',
          type,
          start,
          end,
          from,
          to,
          sample: (t) => sample(t, start, end)
        });
        state.cursor = end;
        state.current = scene._copyPose(to);
        return api;
      }
    };
    return api;
  }

  _buildBeat(builder, type, rng, { anchorX = 0, exitPose = null } = {}) {
    const leave = exitPose || this._readyPose();

    if (type === 'sit') {
      const enter = 1.6 + rng() * 0.4;
      const hold = 4.5 + rng() * 3.0;
      const exit = 1.6 + rng() * 0.4;
      builder.move(enter, this._sitPose(anchorX), 'sit');
      builder.hold(hold);
      builder.move(exit, leave, 'sit');
      return;
    }

    if (type === 'hide') {
      const enter = 1.1 + rng() * 0.3;
      const hold = 4.0 + rng() * 3.0;
      const exit = 1.1 + rng() * 0.3;
      builder.move(enter, this._hidePose(anchorX), 'hide');
      builder.hold(hold);
      builder.move(exit, leave, 'hide');
      return;
    }

    if (type === 'stretch') {
      const enter = 1.2 + rng() * 0.35;
      const hold = 2.2 + rng() * 1.3;
      const exit = 1.1 + rng() * 0.3;
      builder.move(enter, this._stretchPose(anchorX), 'stretch');
      builder.hold(hold);
      builder.move(exit, leave, 'stretch');
      return;
    }

    if (type === 'scratch') {
      const side = rng() > 0.5 ? 1 : -1;
      const pose = this._scratchPose(anchorX, side);
      builder.move(1.0 + rng() * 0.25, pose, 'scratch');
      builder.action(
        2.8 + rng() * 1.2,
        'scratch',
        (t, start, end) => this._scratchSample(t, start, end, pose),
        pose
      );
      builder.hold(0.3 + rng() * 0.25);
      builder.move(1.0 + rng() * 0.25, leave, 'scratch');
      return;
    }

    if (type === 'pace') {
      this._beatPace(builder, rng, anchorX, leave);
      return;
    }

    if (type === 'trip') {
      this._beatTrip(builder, rng, anchorX, leave);
      return;
    }

    const side = rng() > 0.5 ? 1 : -1;

    if (type === 'yawn') {
      const pose = this._yawnPose(anchorX, side);
      builder.move(1.0 + rng() * 0.3, pose, 'yawn');
      builder.action(
        2.2 + rng() * 1.0,
        'yawn',
        (t, start, end) => this._fidgetSample(t, start, end, pose, (p, elapsed, env, base) => {
          const omega = Math.PI * 2 * 1.2;
          p.right.y = base.right.y + Math.sin(elapsed * omega) * 0.012 * env;
          p.right.x = base.right.x + Math.cos(elapsed * omega * 0.5) * 0.006 * env;
          p.headTilt = base.headTilt + Math.sin(elapsed * omega * 0.5) * 0.035 * env;
          p.left.y = base.left.y - Math.sin(elapsed * omega * 0.5) * 0.02 * env;
        }),
        pose
      );
      builder.hold(0.3 + rng() * 0.2);
      builder.move(1.0 + rng() * 0.3, leave, 'yawn');
      return;
    }

    if (type === 'wave') {
      const pose = this._wavePose(anchorX, side);
      builder.move(1.0 + rng() * 0.2, pose, 'wave');
      builder.action(
        2.2 + rng() * 1.0,
        'wave',
        (t, start, end) => this._fidgetSample(t, start, end, pose, (p, elapsed, env, base) => {
          const omega = Math.PI * 2 * 1.9;
          p.right.x = base.right.x + Math.sin(elapsed * omega) * 0.06 * env;
          p.right.y = base.right.y + Math.cos(elapsed * omega) * 0.014 * env;
          p.headTilt = base.headTilt + Math.sin(elapsed * omega * 0.5) * 0.025 * env;
        }),
        pose
      );
      builder.hold(0.3 + rng() * 0.2);
      builder.move(0.95 + rng() * 0.25, leave, 'wave');
      return;
    }

    if (type === 'shrug') {
      const pose = this._shrugPose(anchorX);
      builder.move(1.0 + rng() * 0.2, pose, 'shrug');
      builder.action(
        1.6 + rng() * 0.8,
        'shrug',
        (t, start, end) => this._fidgetSample(t, start, end, pose, (p, elapsed, env, base) => {
          const omega = Math.PI * 2 * 1.5;
          const lift = Math.abs(Math.sin(elapsed * omega));
          p.left.y = base.left.y - lift * 0.03 * env;
          p.right.y = base.right.y - lift * 0.03 * env;
          p.left.x = base.left.x - Math.sin(elapsed * omega) * 0.02 * env;
          p.right.x = base.right.x + Math.sin(elapsed * omega) * 0.02 * env;
          p.headTilt = base.headTilt + Math.sin(elapsed * omega * 0.5) * 0.07 * env;
          p.drop = base.drop - lift * 0.015 * env;
        }),
        pose
      );
      builder.hold(0.25 + rng() * 0.2);
      builder.move(0.95 + rng() * 0.2, leave, 'shrug');
      return;
    }

    if (type === 'dust') {
      const pose = this._dustPose(anchorX, side);
      builder.move(1.0 + rng() * 0.2, pose, 'dust');
      builder.action(
        2.2 + rng() * 1.0,
        'dust',
        (t, start, end) => this._fidgetSample(t, start, end, pose, (p, elapsed, env, base) => {
          const omega = Math.PI * 2 * 2.3;
          p.left.x = base.left.x + Math.sin(elapsed * omega) * 0.03 * env;
          p.left.y = base.left.y + Math.abs(Math.sin(elapsed * omega * 0.5)) * 0.04 * env;
          p.right.x = base.right.x - Math.sin(elapsed * omega) * 0.028 * env;
          p.right.y = base.right.y + Math.cos(elapsed * omega * 0.5) * 0.04 * env;
          p.headTilt = base.headTilt + Math.sin(elapsed * omega * 0.4) * 0.025 * env;
        }),
        pose
      );
      builder.hold(0.3 + rng() * 0.2);
      builder.move(0.95 + rng() * 0.25, leave, 'dust');
      return;
    }

    if (type === 'watch') {
      const pose = this._watchPose(anchorX, side);
      builder.move(1.0 + rng() * 0.2, pose, 'watch');
      builder.action(
        2.2 + rng() * 0.9,
        'watch',
        (t, start, end) => this._fidgetSample(t, start, end, pose, (p, elapsed, env, base) => {
          const omega = Math.PI * 2 * 2.1;
          const tap = Math.abs(Math.sin(elapsed * omega));
          p.right.x = base.right.x - tap * 0.018 * env;
          p.right.y = base.right.y - tap * 0.022 * env;
          p.headTilt = base.headTilt + Math.sin(elapsed * omega * 0.5) * 0.025 * env;
        }),
        pose
      );
      builder.hold(0.3 + rng() * 0.2);
      builder.move(0.95 + rng() * 0.2, leave, 'watch');
      return;
    }

    // Stare: pause, hands on his hips, and watch the clock from wherever he is.
    const enter = 1.3 + rng() * 0.35;
    const hold = 4.5 + rng() * 3.0;
    const exit = 1.2 + rng() * 0.3;
    builder.move(enter, this._starePose(anchorX, side), 'stare');
    builder.hold(hold);
    builder.move(exit, leave, 'stare');
  }

  _fidgetSample(t, start, end, basePose, edit) {
    const pose = this._copyPose(basePose);
    const progress = clamp((t - start) / (end - start), 0, 1);
    const envelope = Math.sin(Math.PI * progress);
    edit(pose, t - start, envelope, basePose);
    return pose;
  }

  _scratchSample(t, start, end, basePose) {
    const pose = this._copyPose(basePose);
    const progress = clamp((t - start) / (end - start), 0, 1);
    const envelope = Math.sin(Math.PI * progress);
    const elapsed = t - start;
    const omega = Math.PI * 2 * 2.6;
    pose.right = {
      x: basePose.right.x + Math.sin(elapsed * omega) * 0.020 * envelope,
      y: basePose.right.y + Math.cos(elapsed * omega) * 0.010 * envelope
    };
    pose.headTilt = basePose.headTilt + Math.sin(elapsed * omega * 0.5) * 0.035 * envelope;
    return pose;
  }

  _addPaceSegment(builder, fromX, toX, cycles, duration) {
    builder.action(
      duration,
      'pace',
      (t, start, end) => this._paceSample(t, start, end, fromX, toX, cycles),
      this._walkPose(toX)
    );
  }

  _paceSample(t, start, end, fromX, toX, cycles) {
    const progress = clamp((t - start) / (end - start), 0, 1);
    const x = lerp(fromX, toX, easeInOutSine(progress));
    const direction = Math.sign(toX - fromX) || 1;
    const phase = progress * Math.PI * 2 * cycles;
    const stride = Math.sin(phase) * direction;
    const swing = stride;
    const leanWave = Math.sin(phase * 0.5);

    const pose = this._walkPose(x);
    pose.stride = stride;
    pose.drop = -0.016 * Math.abs(Math.sin(phase));
    pose.leanX = leanWave * 0.015;
    pose.headTilt = leanWave * 0.045 * direction;
    pose.left = {
      x: x - 0.18 + swing * 0.035,
      y: 0.56 - Math.abs(swing) * 0.02
    };
    pose.right = {
      x: x + 0.18 - swing * 0.035,
      y: 0.56 - Math.abs(swing) * 0.02
    };
    return pose;
  }

  _beatPace(builder, rng, anchorX, exitPose) {
    const side = rng() > 0.5 ? 1 : -1;
    const laps = 1 + (rng() > 0.5 ? 1 : 0);
    const halfPass = 0.85 + rng() * 0.2;
    const fullPass = 1.7 + rng() * 0.35;
    const pause = 0.22 + rng() * 0.14;
    const startX = this._boundedX(anchorX);
    const exitX = this._boundedX(exitPose.shiftX ?? 0);
    const extreme = 0.27;

    builder.move(0.6 + rng() * 0.12, this._walkPose(startX), 'pace');
    let x = startX;
    let target = side * extreme;
    if (Math.abs(target - startX) < 0.14) target = -side * extreme;
    this._addPaceSegment(builder, x, target, 1, halfPass);
    builder.hold(pause);
    x = target;

    for (let lap = 0; lap < laps; lap++) {
      target = -x;
      this._addPaceSegment(builder, x, target, 2, fullPass);
      builder.hold(pause);
      x = target;
    }

    // Walk to wherever the routine should leave him: centre for the final
    // routine, or a random resting spot between routines.
    if (Math.abs(exitX - x) > 0.06) {
      const cycles = Math.abs(exitX - x) > 0.28 ? 2 : 1;
      const distanceFactor = 0.65 + Math.min(1, Math.abs(exitX - x) / 0.54) * 0.35;
      const duration = halfPass * distanceFactor + (cycles - 1) * fullPass * distanceFactor;
      this._addPaceSegment(builder, x, exitX, cycles, duration);
      builder.hold(0.1);
    }
    builder.move(0.75 + rng() * 0.2, exitPose, 'pace');
  }

  _beatTrip(builder, rng, anchorX, exitPose) {
    const side = rng() > 0.5 ? 1 : -1;
    const baseX = clamp(anchorX, -0.13, 0.13);
    builder.move(0.6 + rng() * 0.15, this._walkPose(this._boundedX(baseX + side * 0.03)), 'trip');

    const flail = this._readyPose();
    flail.shiftX = baseX + side * 0.13;
    flail.leanX = side * 0.10;
    flail.sit = 0.10;
    flail.drop = -0.015;
    flail.headTilt = side * 0.20;
    flail.left = { x: flail.shiftX - 0.29, y: 0.16 };
    flail.right = { x: flail.shiftX + 0.30, y: 0.02 };
    flail.leftTool = 0;
    flail.rightTool = 0;
    builder.move(0.3 + rng() * 0.08, flail, 'trip', easeInCubic);

    const down = this._readyPose();
    down.shiftX = baseX + side * 0.18;
    down.leanX = side * 0.14;
    down.sit = 0.72;
    down.drop = 0.05;
    down.headTilt = side * 0.10;
    down.left = { x: down.shiftX - 0.25, y: 0.64 };
    down.right = { x: down.shiftX + 0.26, y: 0.63 };
    down.leftTool = 0;
    down.rightTool = 0;
    builder.move(0.36 + rng() * 0.08, down, 'trip', easeOutCubic);
    builder.hold(0.75 + rng() * 0.35);

    const kneel = this._readyPose();
    kneel.shiftX = baseX + side * 0.12;
    kneel.leanX = side * 0.06;
    kneel.sit = 0.42;
    kneel.drop = 0.03;
    kneel.headTilt = -side * 0.04;
    kneel.left = { x: kneel.shiftX - 0.20, y: 0.62 };
    kneel.right = { x: kneel.shiftX + 0.20, y: 0.62 };
    kneel.leftTool = 0;
    kneel.rightTool = 0;
    builder.move(0.6 + rng() * 0.15, kneel, 'trip');

    const recover = this._readyPose();
    recover.shiftX = baseX + side * 0.06;
    recover.headTilt = -side * 0.13;
    recover.left = { x: recover.shiftX - 0.185, y: 0.56 };
    recover.right = { x: recover.shiftX + 0.185, y: 0.56 };
    recover.leftTool = 0;
    recover.rightTool = 0;
    builder.move(0.7 + rng() * 0.15, recover, 'trip');
    builder.hold(0.45 + rng() * 0.25);
    builder.move(0.85 + rng() * 0.2, exitPose, 'trip');
  }

  _idleActorAt(idle, t) {
    let last = null;
    for (const segment of idle.segments) {
      if (t < segment.start) break;
      if (t < segment.end) return segment.sample(t);
      last = segment;
    }
    return last ? this._copyPose(last.to) : this._readyPose();
  }

  _buildWork(clockTime) {
    const newMinute = clockTime.minute % 60;
    const newHour = clockTime.hour % 24;
    const oldMinute = (newMinute + 59) % 60;
    const hourChanged = newMinute === 0;
    const oldHour = hourChanged ? (newHour + 23) % 24 : newHour;

    const angles = {
      oldMinute: oldMinute * 6 * DEG,
      minute: newMinute * 6 * DEG,
      oldHour: (oldHour % 12) * 30 * DEG,
      hour: (newHour % 12) * 30 * DEG
    };

    const keys = {
      oldMinute: `${oldHour % 12}:${oldMinute}`,
      minute: `${newHour % 12}:${newMinute}`,
      oldHour: `${oldHour % 12}`,
      hour: `${newHour % 12}`
    };

    const eraseTrack = [];
    const drawTrack = [];
    const cursors = { erase: 0, draw: 0 };

    const trackFor = (arm) => (arm === 'erase' ? eraseTrack : drawTrack);
    const readyFor = (arm) => (arm === 'erase' ? READY_LEFT : READY_RIGHT);

    const add = (arm, duration, segment) => {
      const track = trackFor(arm);
      const t0 = cursors[arm];
      const entry = { ...segment, t0, t1: t0 + duration };
      track.push(entry);
      cursors[arm] = t0 + duration;
      return entry;
    };

    const hold = (arm, duration) => {
      if (duration <= 0.0001) return;
      const track = trackFor(arm);
      const point = track.length ? track[track.length - 1].to : readyFor(arm);
      add(arm, duration, {
        type: 'hold',
        from: copyPoint(point),
        to: copyPoint(point),
        ease: linear
      });
    };

    // Eraser arm (left hand, yellow cloth).
    add('erase', 0.9, {
      type: 'reach',
      from: copyPoint(READY_LEFT),
      to: pointOnRay(angles.oldMinute, 0.07),
      ease: easeInOutCubic
    });
    const minuteWipe = add('erase', hourChanged ? 1.8 : 1.9, {
      type: 'wipe',
      hand: 'minute',
      angle: angles.oldMinute,
      from: pointOnRay(angles.oldMinute, 0.07),
      to: pointOnRay(angles.oldMinute, MINUTE_LENGTH + 0.035),
      ease: easeInOutSine
    });

    let hourWipe = null;

    if (hourChanged) {
      const reachHour = add('erase', 0.85, {
        type: 'reach',
        from: copyPoint(minuteWipe.to),
        to: pointOnRay(angles.oldHour, 0.07),
        ease: easeInOutCubic
      });
      hourWipe = add('erase', 1.5, {
        type: 'wipe',
        hand: 'hour',
        angle: angles.oldHour,
        from: copyPoint(reachHour.to),
        to: pointOnRay(angles.oldHour, HOUR_LENGTH + 0.035),
        ease: easeInOutSine
      });
      add('erase', 1.0, {
        type: 'return',
        from: copyPoint(hourWipe.to),
        to: copyPoint(READY_LEFT),
        ease: easeInOutCubic
      });
    } else {
      add('erase', 1.0, {
        type: 'return',
        from: copyPoint(minuteWipe.to),
        to: copyPoint(READY_LEFT),
        ease: easeInOutCubic
      });
    }

    // Drawing arm (right hand, brush). Each hand takes between one and three
    // brush passes; the hand that is painted stays exactly how it was laid
    // down, including any stray bristles.
    const minutePaintPasses = [];
    const hourPaintPasses = [];

    const paintPassesAt = (kind, key, angle, length, passList) => {
      let point = pointOnRay(angle, 0.04);
      const passCount = this.painter.passCount(kind, key);
      for (let i = 0; i < passCount; i++) {
        if (i > 0) {
          const lift = add('draw', 0.32, {
            type: 'lift',
            hand: kind,
            from: copyPoint(point),
            to: pointOnRay(angle, 0.04),
            ease: easeInOutCubic
          });
          point = lift.to;
        }
        const speedHash = hashString(`${kind}:${key}:pass:${i}`);
        const passDuration = 1.0 + (speedHash % 46) / 100;
        const paint = add('draw', passDuration, {
          type: 'paint',
          hand: kind,
          pass: i,
          angle,
          from: copyPoint(point),
          to: pointOnRay(angle, length),
          ease: easeInOutSine
        });
        passList.push({ t0: paint.t0, t1: paint.t1, pass: i });
        point = paint.to;
      }
      return point;
    };

    hold('draw', Math.max(0, cursors.erase - 0.45));

    const reachMinute = add('draw', 0.5, {
      type: 'reach',
      from: copyPoint(READY_RIGHT),
      to: pointOnRay(angles.minute, 0.04),
      ease: easeInOutCubic
    });
    let lastPoint = paintPassesAt(
      'minute',
      keys.minute,
      angles.minute,
      MINUTE_LENGTH,
      minutePaintPasses
    );

    if (hourChanged) {
      add('draw', 0.5, {
        type: 'reach',
        from: copyPoint(lastPoint),
        to: pointOnRay(angles.hour, 0.04),
        ease: easeInOutCubic
      });
      lastPoint = paintPassesAt(
        'hour',
        keys.hour,
        angles.hour,
        HOUR_LENGTH,
        hourPaintPasses
      );
    }

    add('draw', 0.9, {
      type: 'return',
      from: copyPoint(lastPoint),
      to: copyPoint(READY_RIGHT),
      ease: easeInOutCubic
    });

    const duration = cursors.draw;
    hold('erase', duration - cursors.erase);

    return {
      duration,
      angles,
      keys,
      hourChanged,
      eraseTrack,
      drawTrack,
      minuteWipe,
      hourWipe,
      minutePaintPasses,
      hourPaintPasses
    };
  }

  _sampleArm(track, t) {
    let current = null;
    for (const segment of track) {
      if (t < segment.t0) break;
      current = segment;
    }
    if (!current) {
      return { target: copyPoint(track[0].from), wobble: 0 };
    }
    if (t >= current.t1) {
      return { target: copyPoint(current.to), wobble: 0 };
    }

    const progress = clamp((t - current.t0) / (current.t1 - current.t0), 0, 1);
    const eased = current.ease(progress);
    return {
      target: {
        x: lerp(current.from.x, current.to.x, eased),
        y: lerp(current.from.y, current.to.y, eased)
      },
      wobble: current.type === 'wipe' ? progress * Math.PI * 5 : 0
    };
  }

  _settledHands(work) {
    return [
      { kind: 'hour', key: work.keys.hour, angle: work.angles.hour, mode: 'full' },
      { kind: 'minute', key: work.keys.minute, angle: work.angles.minute, mode: 'full' }
    ];
  }

  _workFrameAt(work, t) {
    const erase = this._sampleArm(work.eraseTrack, t);
    const draw = this._sampleArm(work.drawTrack, t);
    const { angles, keys, hourChanged } = work;

    const eraseRadius = Math.hypot(erase.target.x, erase.target.y);
    const drawRadius = Math.hypot(draw.target.x, draw.target.y);
    const targetSum = erase.target.x + draw.target.x;
    const shiftX = clamp(targetSum * 0.18, -0.13, 0.13);
    const headTilt = clamp(targetSum * 0.24, -0.14, 0.14);

    const actor = {
      shiftX,
      leanX: 0,
      sit: 0,
      stool: 0,
      stride: 0,
      drop: 0,
      headTilt,
      left: erase.target,
      right: draw.target,
      leftTool: 1,
      rightTool: 1,
      wobbleL: erase.wobble,
      wobbleR: 0
    };

    const hands = [];
    const pushOld = (kind, key, angle, length, wipe) => {
      if (!wipe) return;
      if (t < wipe.t0) {
        hands.push({ kind, key, angle, mode: 'full' });
      } else if (t < wipe.t1 && eraseRadius < length + 0.03) {
        hands.push({ kind, key, angle, mode: 'erase', radius: eraseRadius });
      }
    };
    const pushNew = (kind, key, angle, passes) => {
      if (!passes || !passes.length) return;
      const last = passes[passes.length - 1];
      if (t >= last.t1) {
        hands.push({ kind, key, angle, mode: 'full' });
        return;
      }

      for (let i = 0; i < passes.length; i++) {
        const pass = passes[i];
        if (t < pass.t0) {
          if (i > 0) hands.push({ kind, key, angle, mode: 'partial', count: i });
          return;
        }
        if (t < pass.t1) {
          if (drawRadius > 0.006) {
            hands.push({ kind, key, angle, mode: 'paint', pass: i, front: drawRadius });
          } else if (i > 0) {
            hands.push({ kind, key, angle, mode: 'partial', count: i });
          }
          return;
        }
      }
    };

    if (hourChanged) {
      pushOld('hour', keys.oldHour, angles.oldHour, HOUR_LENGTH, work.hourWipe);
      pushNew('hour', keys.hour, angles.hour, work.hourPaintPasses);
    } else {
      hands.push({ kind: 'hour', key: keys.hour, angle: angles.hour, mode: 'full' });
    }

    pushOld('minute', keys.oldMinute, angles.oldMinute, MINUTE_LENGTH, work.minuteWipe);
    pushNew('minute', keys.minute, angles.minute, work.minutePaintPasses);

    return { actor, working: true, hands };
  }

  _minuteFrameAt(plan, t) {
    if (t < plan.work.duration) return this._workFrameAt(plan.work, t);
    return {
      actor: this._idleActorAt(plan.idle, t),
      working: false,
      hands: this._settledHands(plan.work)
    };
  }

  /* ---------------------------------------------------------------------- */
  /* Rendering                                                              */
  /* ---------------------------------------------------------------------- */

  _renderStatic() {
    const ctx = this.staticCtx;
    const { width, height, cx, cy, radius: R } = this.layout;

    ctx.setTransform(this.staticDpr, 0, 0, this.staticDpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    this._drawBackdrop(ctx);
    this._drawHousing(ctx);

    // Everything on the circular frosted dial that never moves.
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, TAU);
    ctx.clip();

    const base = ctx.createRadialGradient(
      cx - R * 0.26, cy - R * 0.32, R * 0.08,
      cx, cy, R * 1.12
    );
    base.addColorStop(0, '#eceef0');
    base.addColorStop(0.62, '#dfe2e5');
    base.addColorStop(1, '#c6cad0');
    ctx.fillStyle = base;
    ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

    // Frosted glass tint and a soft sheen from the upper left.
    const glass = ctx.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
    glass.addColorStop(0, 'rgba(247, 248, 249, 0.50)');
    glass.addColorStop(0.48, 'rgba(232, 235, 239, 0.40)');
    glass.addColorStop(1, 'rgba(203, 208, 216, 0.52)');
    ctx.fillStyle = glass;
    ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

    const sheen = ctx.createRadialGradient(
      cx - R * 0.42, cy - R * 0.5, 0,
      cx - R * 0.42, cy - R * 0.5, R * 1.15
    );
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.22)');
    sheen.addColorStop(0.55, 'rgba(255, 255, 255, 0.04)');
    sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(cx - R, cy - R, R * 2, R * 2);

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(R, R);
    ctx.drawImage(this._grain, -1, -1, 2, 2);
    this._drawTicks(ctx);
    ctx.restore();

    // Vignette and inner rim shadow on the glass.
    const edge = ctx.createRadialGradient(cx, cy, R * 0.70, cx, cy, R * 1.02);
    edge.addColorStop(0, 'rgba(32, 36, 44, 0)');
    edge.addColorStop(0.88, 'rgba(32, 36, 44, 0.08)');
    edge.addColorStop(1, 'rgba(20, 24, 30, 0.30)');
    ctx.fillStyle = edge;
    ctx.fillRect(cx - R * 1.05, cy - R * 1.05, R * 2.1, R * 2.1);

    ctx.restore();
    this._drawBezel(ctx);
  }

  _render(frame) {
    const ctx = this.ctx;
    const { dpr, layout } = this;
    const { cx, cy, radius: R } = layout;
    const side = 2 * R;

    // The dynamic canvas covers only the dial square. Its top-left maps to the
    // dial's bounding box; the actor and hands live in this smaller buffer.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, side, side);
    ctx.save();
    ctx.beginPath();
    ctx.arc(R, R, R - 0.75, 0, TAU);
    ctx.clip();

    this._renderBackLayer(frame);
    this._blurBackLayer();

    // The performer sits behind the frosted glass; blending him onto the
    // pre-tinted glass gives the same washed-out look while keeping him blurry.
    ctx.save();
    ctx.globalAlpha = 0.64;
    ctx.drawImage(
      this._blur.canvas,
      R - R * OVERSCAN,
      R - R * OVERSCAN,
      side * OVERSCAN,
      side * OVERSCAN
    );
    ctx.restore();

    ctx.translate(R, R);
    ctx.scale(R, R);
    this._drawHands(ctx, frame);
    ctx.restore();
  }

  _blurBackLayer() {
    const ctx = this._blur.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, LAYER_SIZE, LAYER_SIZE);
    ctx.save();
    // Blur at the small layer's resolution instead of filtering a full-size
    // canvas every frame.
    ctx.filter = `blur(${Math.max(1.2, LAYER_SIZE * 0.0095)}px)`;
    ctx.drawImage(this._back.canvas, 0, 0);
    ctx.restore();
  }

  _drawBackdrop(ctx) {
    const { width, height, cx, cy, radius: R } = this.layout;
    const base = ctx.createLinearGradient(0, 0, width, height);
    base.addColorStop(0, '#1a1c20');
    base.addColorStop(0.42, '#0c0d10');
    base.addColorStop(1, '#050607');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, width, height);

    const light = ctx.createRadialGradient(
      cx - R * 0.22, cy - R * 0.30, R * 0.08,
      cx, cy, Math.max(width, height) * 0.78
    );
    light.addColorStop(0, 'rgba(86, 91, 102, 0.30)');
    light.addColorStop(0.5, 'rgba(34, 37, 44, 0.12)');
    light.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = light;
    ctx.fillRect(0, 0, width, height);
  }

  _drawHousing(ctx) {
    const { width, height, cx, cy, radius: R, door } = this.layout;

    const panel = ctx.createLinearGradient(0, 0, width, height);
    panel.addColorStop(0, 'rgba(255, 255, 255, 0.055)');
    panel.addColorStop(0.3, 'rgba(255, 255, 255, 0.012)');
    panel.addColorStop(0.58, 'rgba(255, 255, 255, 0)');
    panel.addColorStop(1, 'rgba(0, 0, 0, 0.22)');
    ctx.fillStyle = panel;
    ctx.fillRect(0, 0, width, height);

    // Thin inset edge on the cabinet panel.
    const inset = Math.max(4, Math.min(width, height) * 0.008);
    const edgeRadius = Math.min(16, Math.min(width, height) * 0.03);
    roundRectPath(
      ctx,
      inset,
      inset,
      width - inset * 2,
      height - inset * 2,
      edgeRadius
    );
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.065)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Small service door anchored to the bottom-right corner.
    const { x: doorX, y: doorY, w: doorW, h: doorH } = door;
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = R * 0.03;
    ctx.shadowOffsetY = R * 0.01;
    roundRectPath(ctx, doorX, doorY, doorW, doorH, R * 0.018);
    ctx.fillStyle = '#0a0b0d';
    ctx.fill();
    ctx.restore();

    roundRectPath(ctx, doorX, doorY, doorW, doorH, R * 0.018);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.17)';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    roundRectPath(
      ctx,
      doorX + R * 0.018,
      doorY + R * 0.018,
      doorW - R * 0.036,
      doorH - R * 0.036,
      R * 0.012
    );
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(
      doorX + R * 0.042,
      doorY + doorH * 0.52,
      Math.max(2.2, R * 0.012),
      0,
      TAU
    );
    ctx.fillStyle = '#8d7b57';
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.5)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Recessed shadow around the circular opening.
    ctx.beginPath();
    ctx.arc(cx, cy, R + R * 0.045, 0, TAU);
    ctx.fillStyle = '#020304';
    ctx.fill();
  }

  _drawBezel(ctx) {
    const { cx, cy, radius: R } = this.layout;

    ctx.beginPath();
    ctx.arc(cx, cy, R + R * 0.022, 0, TAU);
    ctx.strokeStyle = '#020304';
    ctx.lineWidth = R * 0.044;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, R + R * 0.002, 0, TAU);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = Math.max(1, R * 0.006);
    ctx.stroke();
  }

  _renderBackLayer(frame) {
    const layer = this._back;
    const ctx = layer.ctx;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, LAYER_SIZE, LAYER_SIZE);
    ctx.setTransform(
      this._layerScale, 0, 0, this._layerScale,
      LAYER_SIZE / 2, LAYER_SIZE / 2
    );

    // The dial's frosted glass lives on the static layer; this layer only holds
    // the performer and props, so the ticks and texture are not covered.
    // Red bucket on the floor at the right.
    ctx.save();
    ctx.fillStyle = 'rgba(40, 45, 55, 0.16)';
    ctx.beginPath();
    ctx.ellipse(0.56, 0.955, 0.11, 0.024, 0, 0, TAU);
    ctx.fill();

    ctx.fillStyle = '#b8372e';
    ctx.beginPath();
    ctx.moveTo(0.47, 0.76);
    ctx.lineTo(0.65, 0.76);
    ctx.lineTo(0.615, 0.93);
    ctx.quadraticCurveTo(0.56, 0.955, 0.505, 0.93);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#cf4a3d';
    ctx.beginPath();
    ctx.ellipse(0.56, 0.76, 0.09, 0.023, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#7f261f';
    ctx.beginPath();
    ctx.ellipse(0.56, 0.762, 0.068, 0.015, 0, 0, TAU);
    ctx.fill();

    ctx.strokeStyle = '#8a2a22';
    ctx.lineWidth = 0.015;
    ctx.beginPath();
    ctx.arc(0.56, 0.77, 0.085, Math.PI * 0.05, Math.PI * 0.95);
    ctx.stroke();
    ctx.restore();

    const actor = frame.actor;
    const sit = clamp(actor.sit, 0, 1);
    const stoolAmount = clamp(actor.stool ?? 0, 0, 1);
    const shift = actor.shiftX;
    const lean = actor.leanX ?? 0;
    const torsoDrop = actor.drop + sit * SIT_TORSO_DROP;
    const topShift = shift + lean;
    const waistShift = shift + lean * 0.45;
    const stride = clamp(actor.stride ?? 0, -1, 1);

    // A simple wooden stool for the sitting routine. It fades in as he sits
    // and disappears again when he stands up.
    if (stoolAmount > 0.01) {
      ctx.save();
      ctx.globalAlpha = clamp(stoolAmount * 1.25, 0, 1);
      ctx.translate(shift, 0);

      ctx.fillStyle = 'rgba(40, 45, 55, 0.12)';
      ctx.beginPath();
      ctx.ellipse(0, 1.045, 0.25, 0.03, 0, 0, TAU);
      ctx.fill();

      strokeSegment(ctx, { x: -0.19, y: 0.72 }, { x: -0.21, y: 1.1 }, 0.03, '#6e482b');
      strokeSegment(ctx, { x: 0.19, y: 0.72 }, { x: 0.21, y: 1.1 }, 0.03, '#6e482b');
      strokeSegment(ctx, { x: -0.195, y: 0.9 }, { x: 0.195, y: 0.9 }, 0.024, '#5c3c26');
      roundRectPath(ctx, -0.245, 0.668, 0.49, 0.06, 0.024);
      ctx.fillStyle = '#8f603a';
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 232, 200, 0.22)';
      roundRectPath(ctx, -0.22, 0.674, 0.44, 0.014, 0.007);
      ctx.fill();
      ctx.restore();
    }

    if (actor.drop > 1.30) return;

    const hair = '#2b2724';
    const skin = '#c99974';
    const skinShade = '#b98562';
    const blue = '#2d58a5';
    const blueDark = '#234788';

    // Legs morph from standing straight to sitting on the stool.
    const leftHip = { x: shift - 0.067, y: 0.50 + torsoDrop };
    const rightHip = { x: shift + 0.077, y: 0.50 + torsoDrop };

    const leftStandKnee = { x: shift - 0.078, y: 0.83 + actor.drop };
    const leftStandFoot = { x: shift - 0.09, y: 1.16 + actor.drop };
    const leftSitKnee = { x: shift - 0.21, y: 0.74 + actor.drop };
    const leftSitFoot = { x: shift - 0.185, y: 1.1 + actor.drop };

    const rightStandKnee = { x: shift + 0.088, y: 0.83 + actor.drop };
    const rightStandFoot = { x: shift + 0.10, y: 1.16 + actor.drop };
    const rightSitKnee = { x: shift + 0.22, y: 0.74 + actor.drop };
    const rightSitFoot = { x: shift + 0.195, y: 1.1 + actor.drop };

    const pointLerp = (a, b) => ({
      x: lerp(a.x, b.x, sit),
      y: lerp(a.y, b.y, sit)
    });
    const leftKnee = pointLerp(leftStandKnee, leftSitKnee);
    const leftFoot = pointLerp(leftStandFoot, leftSitFoot);
    const rightKnee = pointLerp(rightStandKnee, rightSitKnee);
    const rightFoot = pointLerp(rightStandFoot, rightSitFoot);

    // Alternating side-steps for pacing: both legs trail in the step direction
    // while the body catches up, and the stepping foot lifts slightly.
    const walkFactor = 1 - sit;
    leftKnee.x += stride * 0.045 * walkFactor;
    leftFoot.x += stride * 0.082 * walkFactor;
    rightKnee.x += stride * 0.045 * walkFactor;
    rightFoot.x += stride * 0.082 * walkFactor;
    leftFoot.y -= Math.max(0, stride) * 0.034 * walkFactor;
    rightFoot.y -= Math.max(0, -stride) * 0.034 * walkFactor;

    strokeSegment(ctx, leftHip, leftKnee, 0.115, blueDark);
    strokeSegment(ctx, leftKnee, leftFoot, 0.11, blueDark);
    strokeSegment(ctx, rightHip, rightKnee, 0.115, '#2a5197');
    strokeSegment(ctx, rightKnee, rightFoot, 0.11, '#2a5197');

    // Torso in blue overalls. The shoulders lean while the hips stay planted.
    ctx.beginPath();
    ctx.moveTo(topShift - 0.145, -0.06 + torsoDrop);
    ctx.quadraticCurveTo(topShift - 0.175, 0.02 + torsoDrop, waistShift - 0.138, 0.20 + torsoDrop);
    ctx.quadraticCurveTo(waistShift - 0.118, 0.36 + torsoDrop, shift - 0.155, 0.56 + torsoDrop);
    ctx.lineTo(shift + 0.155, 0.56 + torsoDrop);
    ctx.quadraticCurveTo(waistShift + 0.118, 0.36 + torsoDrop, waistShift + 0.138, 0.20 + torsoDrop);
    ctx.quadraticCurveTo(topShift + 0.175, 0.02 + torsoDrop, topShift + 0.145, -0.06 + torsoDrop);
    ctx.quadraticCurveTo(topShift, -0.105 + torsoDrop, topShift - 0.145, -0.06 + torsoDrop);
    ctx.closePath();

    const torso = ctx.createLinearGradient(
      topShift - 0.16, -0.08 + torsoDrop,
      topShift + 0.16, 0.56 + torsoDrop
    );
    torso.addColorStop(0, '#3869b9');
    torso.addColorStop(0.55, blue);
    torso.addColorStop(1, blueDark);
    ctx.fillStyle = torso;
    ctx.fill();

    roundRectPath(ctx, topShift - 0.072, 0.075 + torsoDrop, 0.144, 0.095, 0.02);
    ctx.fillStyle = 'rgba(10, 28, 72, 0.16)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(9, 24, 63, 0.28)';
    ctx.lineWidth = 0.007;
    ctx.stroke();

    ctx.fillStyle = '#d9b35b';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(topShift + side * 0.098, 0.058 + torsoDrop, 0.012, 0, TAU);
      ctx.fill();
    }

    // Neck and head, tilted toward whatever he is watching.
    ctx.fillStyle = skinShade;
    roundRectPath(ctx, topShift - 0.036, -0.175 + torsoDrop, 0.072, 0.105, 0.025);
    ctx.fill();

    ctx.save();
    ctx.translate(topShift + 0.005, -0.238 + torsoDrop);
    ctx.rotate(actor.headTilt);

    ctx.fillStyle = hair;
    ctx.beginPath();
    ctx.ellipse(0, -0.037, 0.078, 0.072, 0, 0, TAU);
    ctx.fill();

    ctx.fillStyle = skin;
    ctx.beginPath();
    ctx.ellipse(0, 0, 0.066, 0.08, 0, 0, TAU);
    ctx.fill();

    ctx.fillStyle = '#d3a57f';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(side * 0.067, 0.003, 0.012, 0.022, 0, 0, TAU);
      ctx.fill();
    }

    ctx.fillStyle = hair;
    ctx.beginPath();
    ctx.ellipse(0, -0.056, 0.069, 0.038, 0, 0, TAU);
    ctx.fill();
    ctx.restore();

    // Both arms always sit behind the frosted glass with the rest of him.
    this._drawActorArms(ctx, actor, torsoDrop);
  }

  _drawActorArms(ctx, actor, torsoDrop) {
    const upperShift = actor.shiftX + (actor.leanX ?? 0);
    this._drawArm(
      ctx,
      { x: upperShift - 0.145, y: -0.065 + torsoDrop },
      actor.left,
      -POLE_X,
      'cloth',
      actor.leftTool,
      actor.wobbleL
    );
    this._drawArm(
      ctx,
      { x: upperShift + 0.145, y: -0.065 + torsoDrop },
      actor.right,
      POLE_X,
      'brush',
      actor.rightTool,
      actor.wobbleR
    );
  }

  _drawArm(ctx, shoulder, target, poleX, tool, toolAlpha, wobble) {
    const side = poleX > 0 ? 1 : -1;
    const l1 = 0.32;
    const l2 = 0.33;
    const dx = target.x - shoulder.x;
    const dy = target.y - shoulder.y;
    const rawDistance = Math.max(0.001, Math.hypot(dx, dy));
    const distance = clamp(rawDistance, 0.17, l1 + l2 - 0.004);
    const wrist = {
      x: shoulder.x + (dx / rawDistance) * distance,
      y: shoulder.y + (dy / rawDistance) * distance
    };

    const baseAngle = Math.atan2(dy, dx);
    const cosBend = clamp(
      (l1 * l1 + distance * distance - l2 * l2) / (2 * l1 * distance),
      -1,
      1
    );
    const bend = Math.acos(cosBend);

    // Candidate elbows, then pick the anatomically natural one:
    //  - a hand on the opposite side of the body folds the elbow down in front
    //    of the torso rather than wrapping the arm over the head,
    //  - a low hand keeps the elbow below the shoulder and outward,
    //  - a raised hand on his own side lets the elbow lift out to the side.
    const makeElbow = (angle) => ({
      x: shoulder.x + Math.cos(angle) * l1,
      y: shoulder.y + Math.sin(angle) * l1
    });
    const elbowA = makeElbow(baseAngle - bend);
    const elbowB = makeElbow(baseAngle + bend);
    const outward = (a, b) => {
      const diff = side * (a.x - b.x);
      if (Math.abs(diff) > 0.002) return diff > 0 ? a : b;
      return Math.abs(a.y - b.y) > 0.002 ? (a.y > b.y ? a : b) : a;
    };
    const lower = (a, b) => {
      const diff = a.y - b.y;
      if (Math.abs(diff) > 0.002) return diff > 0 ? a : b;
      return side * (a.x - b.x) >= 0 ? a : b;
    };

    const crossBody = side > 0
      ? target.x < shoulder.x - 0.12
      : target.x > shoulder.x + 0.12;
    let elbow;
    if (crossBody) {
      elbow = lower(elbowA, elbowB);
    } else if (target.y >= shoulder.y - 0.02) {
      const aLow = elbowA.y >= shoulder.y + 0.005;
      const bLow = elbowB.y >= shoulder.y + 0.005;
      if (aLow && bLow) elbow = outward(elbowA, elbowB);
      else if (aLow) elbow = elbowA;
      else if (bLow) elbow = elbowB;
      else elbow = lower(elbowA, elbowB);
    } else {
      elbow = outward(elbowA, elbowB);
    }

    // Keep following the same IK branch from frame to frame so the elbow never
    // snaps to the other side mid-movement. If he jumps to a new pose, fall
    // back to the anatomical choice above.
    const armKey = side > 0 ? 'right' : 'left';
    const previous = this._elbowMemory[armKey];
    if (previous) {
      const distA = Math.hypot(elbowA.x - previous.x, elbowA.y - previous.y);
      const distB = Math.hypot(elbowB.x - previous.x, elbowB.y - previous.y);
      const nearest = distA <= distB ? elbowA : elbowB;
      if (Math.min(distA, distB) < 0.16) elbow = nearest;
    }
    this._elbowMemory[armKey] = elbow;

    const forearmAngle = Math.atan2(elbow.y - wrist.y, elbow.x - wrist.x);
    const gripOffset = tool === 'brush' ? 0.048 : 0.018;
    const grip = {
      x: wrist.x + Math.cos(forearmAngle) * gripOffset,
      y: wrist.y + Math.sin(forearmAngle) * gripOffset
    };

    const armSkin = '#bd977b';
    const armShade = '#b0856c';
    const sleeve = '#3a5f9d';
    const clothColor = '#d3b34a';

    // Smooth curve through shoulder, elbow and wrist.
    const control = {
      x: 2 * elbow.x - 0.5 * (shoulder.x + wrist.x),
      y: 2 * elbow.y - 0.5 * (shoulder.y + wrist.y)
    };
    const limbWidth = (t) => (
      t < 0.5
        ? lerp(0.064, 0.058, t / 0.5)
        : lerp(0.058, 0.047, (t - 0.5) / 0.5)
    );
    const armPoints = this._curvePoints(shoulder, control, wrist, 0, 1, 14, limbWidth);
    this._drawTube(ctx, armPoints, armSkin);

    // Slightly darker forearm blend for depth.
    const forearmPoints = this._curvePoints(
      shoulder, control, wrist, 0.52, 1, 9,
      (t) => lerp(0.053, 0.046, (t - 0.52) / 0.48)
    );
    ctx.save();
    ctx.globalAlpha *= 0.35;
    this._drawTube(ctx, forearmPoints, armShade);
    ctx.restore();

    // Curved sleeve cap with a soft cuff.
    const sleevePoints = this._curvePoints(
      shoulder, control, wrist, 0, 0.38, 8,
      (t) => lerp(0.082, 0.069, t / 0.38)
    );
    this._drawTube(ctx, sleevePoints, sleeve);
    const cuff = sleevePoints[sleevePoints.length - 1];
    ctx.strokeStyle = 'rgba(20, 42, 86, 0.28)';
    ctx.lineWidth = 0.012;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cuff.x - cuff.nx * 0.034, cuff.y - cuff.ny * 0.034);
    ctx.lineTo(cuff.x + cuff.nx * 0.034, cuff.y + cuff.ny * 0.034);
    ctx.stroke();

    const alpha = clamp(toolAlpha, 0, 1);

    if (tool === 'brush' && alpha > 0.01) {
      ctx.save();
      ctx.globalAlpha *= alpha;
      ctx.translate(wrist.x, wrist.y);
      ctx.rotate(forearmAngle + 0.8);

      ctx.fillStyle = '#1a1b1c';
      ctx.beginPath();
      ctx.ellipse(-0.01, 0, 0.036, 0.024, 0, 0, TAU);
      ctx.fill();

      ctx.strokeStyle = '#a89476';
      ctx.lineWidth = 0.021;
      ctx.lineCap = 'butt';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(0.04, 0);
      ctx.stroke();

      ctx.strokeStyle = '#44362c';
      ctx.lineWidth = 0.014;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0.038, 0);
      ctx.lineTo(0.145, 0);
      ctx.stroke();
      ctx.restore();
    }

    if (tool === 'cloth' && alpha > 0.01) {
      ctx.save();
      ctx.globalAlpha *= alpha;
      ctx.translate(wrist.x, wrist.y);
      ctx.rotate(0.55 + Math.sin(wobble) * 0.22);
      roundRectPath(ctx, -0.07, -0.048, 0.14, 0.096, 0.02);
      ctx.fillStyle = clothColor;
      ctx.fill();
      ctx.strokeStyle = 'rgba(88, 68, 18, 0.3)';
      ctx.lineWidth = 0.008;
      ctx.stroke();

      ctx.strokeStyle = 'rgba(250, 239, 190, 0.42)';
      ctx.lineWidth = 0.009;
      ctx.beginPath();
      ctx.moveTo(-0.038, -0.013);
      ctx.quadraticCurveTo(0.0, -0.026, 0.037, -0.007);
      ctx.stroke();
      ctx.restore();
    }

    // Rounded hand, oriented along the forearm.
    ctx.save();
    ctx.translate(grip.x, grip.y);
    ctx.rotate(forearmAngle);
    ctx.fillStyle = armSkin;
    ctx.beginPath();
    ctx.ellipse(0, 0, 0.042, 0.034, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  _curvePoints(start, control, end, t0, t1, steps, widthFn) {
    const points = [];
    for (let i = 0; i <= steps; i++) {
      const local = i / steps;
      const t = lerp(t0, t1, local);
      const u = 1 - t;
      points.push({
        x: u * u * start.x + 2 * u * t * control.x + t * t * end.x,
        y: u * u * start.y + 2 * u * t * control.y + t * t * end.y,
        r: widthFn(t) / 2
      });
    }

    for (let i = 0; i < points.length; i++) {
      const prev = points[Math.max(0, i - 1)];
      const next = points[Math.min(points.length - 1, i + 1)];
      let tx = next.x - prev.x;
      let ty = next.y - prev.y;
      const length = Math.hypot(tx, ty) || 1;
      tx /= length;
      ty /= length;
      points[i].nx = -ty;
      points[i].ny = tx;
    }
    return points;
  }

  _drawTube(ctx, points, color) {
    const left = points.map((p) => ({
      x: p.x + p.nx * p.r,
      y: p.y + p.ny * p.r
    }));
    const right = points.map((p) => ({
      x: p.x - p.nx * p.r,
      y: p.y - p.ny * p.r
    }));

    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(left[0].x, left[0].y);
    for (let i = 1; i < left.length; i++) ctx.lineTo(left[i].x, left[i].y);
    for (let i = right.length - 1; i >= 0; i--) ctx.lineTo(right[i].x, right[i].y);
    ctx.closePath();
    ctx.fill();

    for (const end of [points[0], points[points.length - 1]]) {
      ctx.beginPath();
      ctx.arc(end.x, end.y, end.r, 0, TAU);
      ctx.fill();
    }
  }

  _drawTicks(ctx) {
    ctx.fillStyle = '#0c0d0f';
    for (const minute of TICK_MINUTES) {
      const major = minute % 5 === 0;
      const inner = major ? 0.842 : 0.895;
      const outer = 0.948;
      const width = major ? 0.033 : 0.009;

      ctx.save();
      ctx.rotate(minute * 6 * DEG);
      ctx.fillRect(-width / 2, -outer, width, outer - inner);
      ctx.restore();
    }
  }

  _drawHands(ctx, frame) {
    for (const hand of frame.hands) {
      this.painter.drawHand(ctx, hand);
    }
    this.painter.drawHub(ctx);
  }
}
