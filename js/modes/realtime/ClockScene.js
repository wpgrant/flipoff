const TAU = Math.PI * 2;
const DEG = Math.PI / 180;

const OVERSCAN = 1.08;
const LAYER_SIZE = 640;

const MINUTE_LENGTH = 0.50;
const MINUTE_WIDTH = 0.029;
const HOUR_LENGTH = 0.37;
const HOUR_WIDTH = 0.036;
const HUB_RADIUS = 0.028;

const IDLE_POINT = { x: 0.20, y: 0.31 };
const POLE_X = 0.45;
const POLE_Y = 0.9;

const TICK_MINUTES = Array.from({ length: 60 }, (_, index) => index);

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

/**
 * Canvas rendering for the Real Time clock.
 *
 * The dial is drawn in a normalized coordinate system where the clock face
 * has radius 1 and the pivot sits at (0, 0).  Everything behind the frosted
 * glass is rendered to a smaller offscreen canvas and blurred when composited,
 * while the ticks and painted hands stay crisp on the glass.
 */
export class ClockScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');

    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.layout = null;

    this._lastFrame = null;
    this._animation = null;
    this._raf = null;

    this._back = this._createLayer();
    this._arm = this._createLayer();
    this._grain = this._createGrain();

    this._layerScale = LAYER_SIZE / (2 * OVERSCAN);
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

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const width = Math.round(rect.width);
    const height = Math.round(rect.height);
    if (!width || !height) return;

    const rawDpr = window.devicePixelRatio || 1;
    // Keep phones crisp at 3x while capping very large canvases to ~4.5M pixels.
    const pixelCap = Math.sqrt(4500000 / (width * height));
    const dpr = Math.max(1, Math.min(rawDpr, 3, pixelCap));
    if (width === this.width && height === this.height && dpr === this.dpr) {
      return;
    }

    this.width = width;
    this.height = height;
    this.dpr = dpr;
    this.canvas.width = Math.round(width * dpr);
    this.canvas.height = Math.round(height * dpr);
    this._computeLayout();

    if (this._lastFrame) this._render(this._lastFrame);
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
      margin,
      door: {
        x: width - margin - doorW,
        y: height - margin - doorH,
        w: doorW,
        h: doorH
      }
    };
  }

  setSettled(clockTime) {
    this._cancelAnimation();
    this._drawFrame(this._settledFrame(clockTime));
  }

  startTransition(clockTime, elapsedMs = 0) {
    this._cancelAnimation();

    const transition = this._buildTransition(clockTime);
    if (elapsedMs >= transition.duration * 1000) {
      this._drawFrame(this._settledFrame(clockTime));
      return;
    }

    const startedAt = performance.now() - Math.max(0, elapsedMs);
    this._animation = { clockTime, transition, startedAt };

    const tick = (now) => {
      if (!this._animation) return;

      const seconds = Math.max(0, (now - this._animation.startedAt) / 1000);
      if (seconds >= transition.duration) {
        this._animation = null;
        this._raf = null;
        this._drawFrame(this._settledFrame(clockTime));
        return;
      }

      this._drawFrame(this._frameAt(transition, seconds));
      this._raf = requestAnimationFrame(tick);
    };

    this._raf = requestAnimationFrame(tick);
  }

  destroy() {
    this._cancelAnimation();
    this._lastFrame = null;
  }

  _cancelAnimation() {
    if (this._raf) {
      cancelAnimationFrame(this._raf);
      this._raf = null;
    }
    this._animation = null;
  }

  _drawFrame(frame) {
    this._lastFrame = frame;
    if (!this.layout) return;
    this._render(frame);
  }

  /* ---------------------------------------------------------------------- */
  /* Timeline                                                               */
  /* ---------------------------------------------------------------------- */

  _settledFrame(clockTime) {
    const minuteAngle = (clockTime.minute % 60) * 6 * DEG;
    const hourAngle = (clockTime.hour % 12) * 30 * DEG;
    return {
      hands: [
        { angle: hourAngle, len: HOUR_LENGTH, from: 0, width: HOUR_WIDTH },
        { angle: minuteAngle, len: MINUTE_LENGTH, from: 0, width: MINUTE_WIDTH }
      ],
      target: { ...IDLE_POINT },
      tool: 'cloth',
      wobble: 0
    };
  }

  _buildTransition(clockTime) {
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

    const phases = [];
    let cursor = 0;

    const add = (duration, phase) => {
      const entry = { ...phase, t0: cursor, t1: cursor + duration };
      phases.push(entry);
      cursor += duration;
      return entry;
    };

    const moveTo = (point, tool) => add(0.85, {
      type: 'move',
      from: { ...phases[phases.length - 1].to },
      to: point,
      tool,
      ease: easeInOutCubic
    });

    const wipe = (hand, angle, length, duration) => add(duration, {
      type: 'wipe',
      hand,
      angle,
      from: pointOnRay(angle, 0.07),
      to: pointOnRay(angle, length + 0.035),
      tool: 'cloth',
      ease: easeInOutSine
    });

    const paint = (hand, angle, length, duration) => add(duration, {
      type: 'paint',
      hand,
      angle,
      from: pointOnRay(angle, 0.04),
      to: pointOnRay(angle, length),
      tool: 'brush',
      ease: easeInOutSine
    });

    // Pick up the cloth and wipe the previous minute away.
    add(0.9, {
      type: 'move',
      from: { ...IDLE_POINT },
      to: pointOnRay(angles.oldMinute, 0.07),
      tool: 'cloth',
      ease: easeInOutCubic
    });
    const minuteWipe = wipe('minute', angles.oldMinute, MINUTE_LENGTH, 1.9);

    let hourWipe = null;
    let hourPaint = null;

    if (hourChanged) {
      // On the hour, clean the hour hand too before painting the new time.
      moveTo(pointOnRay(angles.oldHour, 0.06), 'cloth');
      hourWipe = wipe('hour', angles.oldHour, HOUR_LENGTH, 1.5);
      moveTo(pointOnRay(angles.minute, 0.04), 'brush');
      const minutePaint = paint('minute', angles.minute, MINUTE_LENGTH, 2.2);
      moveTo(pointOnRay(angles.hour, 0.035), 'brush');
      hourPaint = paint('hour', angles.hour, HOUR_LENGTH, 1.6);
      moveTo({ ...IDLE_POINT }, 'cloth');

      return {
        angles,
        hourChanged: true,
        phases,
        minuteWipe,
        hourWipe,
        minutePaint,
        hourPaint,
        duration: cursor
      };
    }

    moveTo(pointOnRay(angles.minute, 0.04), 'brush');
    const minutePaint = paint('minute', angles.minute, MINUTE_LENGTH, 2.2);
    moveTo({ ...IDLE_POINT }, 'cloth');

    return {
      angles,
      hourChanged: false,
      phases,
      minuteWipe,
      hourWipe: null,
      minutePaint,
      hourPaint: null,
      duration: cursor
    };
  }

  _frameAt(transition, t) {
    const { angles, phases, hourChanged } = transition;

    let active = phases[phases.length - 1];
    for (const phase of phases) {
      if (t >= phase.t0 && t < phase.t1) {
        active = phase;
        break;
      }
    }

    const progress = clamp((t - active.t0) / (active.t1 - active.t0), 0, 1);
    const eased = active.ease(progress);
    const target = {
      x: lerp(active.from.x, active.to.x, eased),
      y: lerp(active.from.y, active.to.y, eased)
    };
    const radius = Math.hypot(target.x, target.y);

    const hands = [];

    if (hourChanged) {
      const { hourWipe, hourPaint, minuteWipe, minutePaint } = transition;

      // Hour hand: old paint gets wiped away, then the new hour is painted.
      if (t < hourWipe.t0) {
        hands.push({ angle: angles.oldHour, len: HOUR_LENGTH, from: 0, width: HOUR_WIDTH });
      } else if (t < hourWipe.t1) {
        const from = clamp(radius - 0.048, 0, HOUR_LENGTH - 0.006);
        hands.push({ angle: angles.oldHour, len: HOUR_LENGTH, from, width: HOUR_WIDTH });
      } else if (t >= hourPaint.t1) {
        hands.push({ angle: angles.hour, len: HOUR_LENGTH, from: 0, width: HOUR_WIDTH });
      } else if (t >= hourPaint.t0) {
        const len = clamp(radius, 0.008, HOUR_LENGTH);
        hands.push({ angle: angles.hour, len, from: 0, width: HOUR_WIDTH });
      }

      // Minute hand.
      if (t < minuteWipe.t0) {
        hands.push({ angle: angles.oldMinute, len: MINUTE_LENGTH, from: 0, width: MINUTE_WIDTH });
      } else if (t < minuteWipe.t1) {
        const from = clamp(radius - 0.048, 0, MINUTE_LENGTH - 0.006);
        hands.push({ angle: angles.oldMinute, len: MINUTE_LENGTH, from, width: MINUTE_WIDTH });
      } else if (t >= minutePaint.t1) {
        hands.push({ angle: angles.minute, len: MINUTE_LENGTH, from: 0, width: MINUTE_WIDTH });
      } else if (t >= minutePaint.t0) {
        const len = clamp(radius, 0.008, MINUTE_LENGTH);
        hands.push({ angle: angles.minute, len, from: 0, width: MINUTE_WIDTH });
      }
    } else {
      hands.push({ angle: angles.hour, len: HOUR_LENGTH, from: 0, width: HOUR_WIDTH });

      if (t < transition.minuteWipe.t0) {
        hands.push({ angle: angles.oldMinute, len: MINUTE_LENGTH, from: 0, width: MINUTE_WIDTH });
      } else if (t < transition.minuteWipe.t1) {
        const from = clamp(radius - 0.048, 0, MINUTE_LENGTH - 0.006);
        hands.push({ angle: angles.oldMinute, len: MINUTE_LENGTH, from, width: MINUTE_WIDTH });
      } else if (t >= transition.minutePaint.t1) {
        hands.push({ angle: angles.minute, len: MINUTE_LENGTH, from: 0, width: MINUTE_WIDTH });
      } else if (t >= transition.minutePaint.t0) {
        const len = clamp(radius, 0.008, MINUTE_LENGTH);
        hands.push({ angle: angles.minute, len, from: 0, width: MINUTE_WIDTH });
      }
    }

    return {
      hands,
      target,
      tool: active.tool,
      wobble: active.type === 'wipe' ? progress * Math.PI * 5 : 0
    };
  }

  /* ---------------------------------------------------------------------- */
  /* Rendering                                                              */
  /* ---------------------------------------------------------------------- */

  _render(frame) {
    const ctx = this.ctx;
    const { width, height, dpr, layout } = this;
    const { cx, cy, radius: R } = layout;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    this._drawBackdrop(ctx);
    this._drawHousing(ctx);
    this._renderBackLayer(frame);
    this._renderArmLayer(frame);

    // Everything inside the circular frosted glass.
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

    // Blurred room and performer behind the glass.
    ctx.save();
    ctx.filter = `blur(${Math.max(2, R * 0.02)}px)`;
    ctx.drawImage(
      this._back.canvas,
      cx - R * OVERSCAN,
      cy - R * OVERSCAN,
      R * 2 * OVERSCAN,
      R * 2 * OVERSCAN
    );
    ctx.restore();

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

    // Fine grain in the glass.
    ctx.drawImage(this._grain, -1, -1, 2, 2);

    this._drawTicks(ctx);
    this._drawHands(ctx, frame);

    // The working arm and tool are in front of the painted hands.
    ctx.save();
    ctx.globalAlpha = 0.86;
    ctx.drawImage(
      this._arm.canvas,
      -OVERSCAN,
      -OVERSCAN,
      OVERSCAN * 2,
      OVERSCAN * 2
    );
    ctx.restore();

    // Vignette and inner rim shadow on the glass.
    const edge = ctx.createRadialGradient(0, 0, 0.70, 0, 0, 1.02);
    edge.addColorStop(0, 'rgba(32, 36, 44, 0)');
    edge.addColorStop(0.88, 'rgba(32, 36, 44, 0.08)');
    edge.addColorStop(1, 'rgba(20, 24, 30, 0.30)');
    ctx.fillStyle = edge;
    ctx.fillRect(-1.05, -1.05, 2.1, 2.1);

    ctx.restore();
    ctx.restore();

    this._drawBezel(ctx);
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

    // The housing fills the viewport, so the dial can scale independently of
    // the aspect ratio and the composition works on portrait phones as well as
    // wide TVs.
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

  _bodyShift(target) {
    return clamp(target.x * 0.26, -0.13, 0.13);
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

    // Wall and floor.
    const wall = ctx.createLinearGradient(0, -1.05, 0, 0.8);
    wall.addColorStop(0, '#e3e5e7');
    wall.addColorStop(1, '#d0d3d7');
    ctx.fillStyle = wall;
    ctx.fillRect(-OVERSCAN, -OVERSCAN, OVERSCAN * 2, OVERSCAN * 2);

    const glow = ctx.createRadialGradient(-0.16, -0.38, 0.02, -0.16, -0.38, 0.95);
    glow.addColorStop(0, 'rgba(255, 255, 255, 0.32)');
    glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(-OVERSCAN, -OVERSCAN, OVERSCAN * 2, OVERSCAN * 2);

    const floor = ctx.createLinearGradient(0, 0.75, 0, 1.1);
    floor.addColorStop(0, '#b8bcc0');
    floor.addColorStop(1, '#9fa4a9');
    ctx.fillStyle = floor;
    ctx.fillRect(-OVERSCAN, 0.76, OVERSCAN * 2, 0.36);

    ctx.strokeStyle = 'rgba(120, 126, 134, 0.35)';
    ctx.lineWidth = 0.018;
    ctx.beginPath();
    ctx.moveTo(-OVERSCAN, 0.765);
    ctx.lineTo(OVERSCAN, 0.765);
    ctx.stroke();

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

    const shift = this._bodyShift(frame.target);
    const hair = '#2b2724';
    const skin = '#c99974';
    const skinShade = '#b98562';
    const blue = '#2d58a5';
    const blueDark = '#234788';

    // Legs.
    strokeSegment(
      ctx,
      { x: shift - 0.065, y: 0.50 },
      { x: shift - 0.09, y: 1.16 },
      0.115,
      blueDark
    );
    strokeSegment(
      ctx,
      { x: shift + 0.075, y: 0.50 },
      { x: shift + 0.10, y: 1.16 },
      0.115,
      '#2a5197'
    );
    ctx.strokeStyle = 'rgba(12, 28, 68, 0.22)';
    ctx.lineWidth = 0.012;
    ctx.beginPath();
    ctx.moveTo(shift - 0.04, 0.58);
    ctx.lineTo(shift - 0.06, 1.08);
    ctx.moveTo(shift + 0.05, 0.58);
    ctx.lineTo(shift + 0.07, 1.08);
    ctx.stroke();

    // Far arm, relaxed at the side.
    const farShoulder = { x: shift - 0.145, y: -0.065 };
    const farElbow = { x: shift - 0.205, y: 0.125 };
    const farHand = { x: shift - 0.19, y: 0.315 };
    strokeSegment(ctx, farShoulder, farElbow, 0.062, skin);
    strokeSegment(ctx, farElbow, farHand, 0.052, skinShade);
    ctx.fillStyle = skin;
    ctx.beginPath();
    ctx.arc(farHand.x, farHand.y, 0.036, 0, TAU);
    ctx.fill();
    strokeSegment(
      ctx,
      farShoulder,
      { x: lerp(farShoulder.x, farElbow.x, 0.34), y: lerp(farShoulder.y, farElbow.y, 0.34) },
      0.08,
      blueDark
    );

    // Torso in blue overalls.
    ctx.beginPath();
    ctx.moveTo(shift - 0.145, -0.06);
    ctx.quadraticCurveTo(shift - 0.175, 0.02, shift - 0.138, 0.20);
    ctx.quadraticCurveTo(shift - 0.118, 0.36, shift - 0.155, 0.56);
    ctx.lineTo(shift + 0.155, 0.56);
    ctx.quadraticCurveTo(shift + 0.118, 0.36, shift + 0.138, 0.20);
    ctx.quadraticCurveTo(shift + 0.175, 0.02, shift + 0.145, -0.06);
    ctx.quadraticCurveTo(shift, -0.105, shift - 0.145, -0.06);
    ctx.closePath();

    const torso = ctx.createLinearGradient(shift - 0.16, -0.08, shift + 0.16, 0.56);
    torso.addColorStop(0, '#3869b9');
    torso.addColorStop(0.55, blue);
    torso.addColorStop(1, blueDark);
    ctx.fillStyle = torso;
    ctx.fill();

    // Bib pocket and buttons.
    roundRectPath(ctx, shift - 0.072, 0.075, 0.144, 0.095, 0.02);
    ctx.fillStyle = 'rgba(10, 28, 72, 0.16)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(9, 24, 63, 0.28)';
    ctx.lineWidth = 0.007;
    ctx.stroke();

    ctx.fillStyle = '#d9b35b';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(shift + side * 0.098, 0.058, 0.012, 0, TAU);
      ctx.fill();
    }

    // Neck and head.
    ctx.fillStyle = skinShade;
    roundRectPath(ctx, shift - 0.036, -0.175, 0.072, 0.105, 0.025);
    ctx.fill();

    ctx.fillStyle = hair;
    ctx.beginPath();
    ctx.ellipse(shift + 0.005, -0.275, 0.078, 0.072, 0, 0, TAU);
    ctx.fill();

    ctx.fillStyle = skin;
    ctx.beginPath();
    ctx.ellipse(shift + 0.005, -0.238, 0.066, 0.08, 0, 0, TAU);
    ctx.fill();

    ctx.fillStyle = '#d3a57f';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(shift + 0.005 + side * 0.067, -0.235, 0.012, 0.022, 0, 0, TAU);
      ctx.fill();
    }

    // Hairline over the forehead.
    ctx.fillStyle = hair;
    ctx.beginPath();
    ctx.ellipse(shift + 0.005, -0.294, 0.069, 0.038, 0, 0, TAU);
    ctx.fill();
  }

  _renderArmLayer(frame) {
    const layer = this._arm;
    const ctx = layer.ctx;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, LAYER_SIZE, LAYER_SIZE);
    ctx.setTransform(
      this._layerScale, 0, 0, this._layerScale,
      LAYER_SIZE / 2, LAYER_SIZE / 2
    );

    const target = frame.target;
    const shift = this._bodyShift(target);
    const shoulder = { x: shift + 0.145, y: -0.065 };
    const l1 = 0.33;
    const l2 = 0.36;
    const dx = target.x - shoulder.x;
    const dy = target.y - shoulder.y;
    const distance = Math.max(0.03, Math.hypot(dx, dy));
    const reach = Math.min(distance, l1 + l2 - 0.004);
    const wrist = {
      x: shoulder.x + (dx / distance) * reach,
      y: shoulder.y + (dy / distance) * reach
    };

    const baseAngle = Math.atan2(dy, dx);
    const cosBend = clamp(
      (l1 * l1 + distance * distance - l2 * l2) / (2 * l1 * distance),
      -1,
      1
    );
    const bend = Math.acos(cosBend);
    const score = (angle) => Math.cos(angle) * POLE_X + Math.sin(angle) * POLE_Y;
    const elbowAngle = score(baseAngle - bend) >= score(baseAngle + bend)
      ? baseAngle - bend
      : baseAngle + bend;
    const elbow = {
      x: shoulder.x + Math.cos(elbowAngle) * l1,
      y: shoulder.y + Math.sin(elbowAngle) * l1
    };

    const forearmAngle = Math.atan2(elbow.y - wrist.y, elbow.x - wrist.x);
    const tool = frame.tool;
    const gripOffset = tool === 'brush' ? 0.048 : 0.018;
    const grip = {
      x: wrist.x + Math.cos(forearmAngle) * gripOffset,
      y: wrist.y + Math.sin(forearmAngle) * gripOffset
    };

    const armSkin = '#bd977b';
    const armShade = '#b0856c';
    const sleeve = '#3a5f9d';
    const cloth = '#d3b34a';

    // Arm: rolled blue sleeve, bare forearm and hand.
    strokeSegment(ctx, shoulder, elbow, 0.06, armSkin);
    strokeSegment(ctx, elbow, wrist, 0.05, armShade);
    strokeSegment(
      ctx,
      shoulder,
      { x: lerp(shoulder.x, elbow.x, 0.36), y: lerp(shoulder.y, elbow.y, 0.36) },
      0.079,
      sleeve
    );

    if (tool === 'brush') {
      ctx.save();
      ctx.translate(wrist.x, wrist.y);
      ctx.rotate(forearmAngle + 0.8);

      // Bristles touch the glass where the new stroke begins.
      ctx.fillStyle = '#1a1b1c';
      ctx.beginPath();
      ctx.ellipse(-0.01, 0, 0.036, 0.024, 0, 0, TAU);
      ctx.fill();

      // Ferrule and wooden handle.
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

    if (tool === 'cloth') {
      ctx.save();
      ctx.translate(wrist.x, wrist.y);
      ctx.rotate(0.55 + Math.sin(frame.wobble) * 0.22);
      roundRectPath(ctx, -0.07, -0.048, 0.14, 0.096, 0.02);
      ctx.fillStyle = cloth;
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

    ctx.fillStyle = armSkin;
    ctx.beginPath();
    ctx.arc(grip.x, grip.y, 0.034, 0, TAU);
    ctx.fill();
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
      const length = hand.len - hand.from;
      if (length < 0.008) continue;

      ctx.save();
      ctx.rotate(hand.angle);
      ctx.strokeStyle = '#0b0c0d';
      ctx.lineWidth = hand.width;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, -Math.max(HUB_RADIUS, hand.from));
      ctx.lineTo(0, -hand.len);
      ctx.stroke();
      ctx.restore();
    }

    ctx.fillStyle = '#0b0c0d';
    ctx.beginPath();
    ctx.arc(0, 0, HUB_RADIUS, 0, TAU);
    ctx.fill();
  }
}
