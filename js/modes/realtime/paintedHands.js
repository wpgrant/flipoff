const TAU = Math.PI * 2;

export const MINUTE_LENGTH = 0.50;
export const HOUR_LENGTH = 0.37;
export const MINUTE_WIDTH = 0.029;
export const HOUR_WIDTH = 0.036;

const HUB_RADIUS = 0.028;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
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

/**
 * Hand-painted clock hands.
 *
 * Each hand is generated deterministically from its stroke key (the minute or
 * hour it represents), so the same wet stroke that is painted during the
 * transition is the one that stays on the glass until it gets wiped away.
 */
export class HandPainter {
  constructor() {
    this._cache = new Map();
    this._hub = this._buildHub();
  }

  drawHand(ctx, entry) {
    const stroke = this._getStroke(entry.kind, entry.key);

    ctx.save();
    ctx.rotate(entry.angle);

    if (entry.mode === 'full') {
      this._paintStroke(ctx, stroke);
    } else if (entry.mode === 'paint') {
      if (entry.radius > 0.006) {
        ctx.save();
        this._clipPaintFront(ctx, stroke, entry.radius);
        ctx.clip();
        this._paintStroke(ctx, stroke);
        ctx.restore();
      }
    } else if (entry.mode === 'erase') {
      if (entry.radius < stroke.length + 0.03) {
        ctx.save();
        this._clipEraseBack(ctx, stroke, entry.radius);
        ctx.clip();
        this._paintStroke(ctx, stroke);
        ctx.restore();
        this._drawSmudges(ctx, stroke, entry.radius);
      }
    }

    ctx.restore();
  }

  drawHub(ctx) {
    const points = this._hub.outline;
    ctx.fillStyle = '#0b0c0e';
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) {
      ctx.lineTo(points[i].x, points[i].y);
    }
    ctx.closePath();
    ctx.fill();

    for (const speck of this._hub.specks) {
      ctx.fillStyle = `rgba(11, 12, 14, ${speck.alpha})`;
      ctx.beginPath();
      ctx.arc(speck.x, speck.y, speck.r, 0, TAU);
      ctx.fill();
    }
  }

  _buildHub() {
    const rng = createRng(90210);
    const outline = [];
    const count = 18;
    for (let i = 0; i < count; i++) {
      const angle = (i / count) * TAU;
      const radius = HUB_RADIUS * (0.93 + (rng() - 0.5) * 0.16);
      outline.push({ x: Math.cos(angle) * radius, y: Math.sin(angle) * radius });
    }

    const specks = [];
    for (let i = 0; i < 2; i++) {
      const angle = rng() * TAU;
      const radius = HUB_RADIUS * (1.25 + rng() * 0.35);
      specks.push({
        x: Math.cos(angle) * radius,
        y: Math.sin(angle) * radius,
        r: 0.0016 + rng() * 0.0014,
        alpha: (0.35 + rng() * 0.3).toFixed(3)
      });
    }
    return { outline, specks };
  }

  _getStroke(kind, key) {
    const cacheKey = `${kind}:${key}`;
    if (this._cache.has(cacheKey)) return this._cache.get(cacheKey);

    const length = kind === 'hour' ? HOUR_LENGTH : MINUTE_LENGTH;
    const width = kind === 'hour' ? HOUR_WIDTH : MINUTE_WIDTH;
    const rng = createRng(hashString(key));
    const samples = 16;

    const wavePhase = rng() * TAU;
    const lateral = (rng() - 0.5) * 0.012;
    const pressurePhase = rng() * TAU;
    const pressureAmp = 0.09 + rng() * 0.09;

    const left = [];
    const right = [];
    const centers = [];
    let edgeLeft = 0;
    let edgeRight = 0;

    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      const y = -t * length;
      const centerX = lateral * Math.sin(t * Math.PI * 1.1 + wavePhase);
      const pressure = 1
        + pressureAmp * Math.sin(t * Math.PI * 1.2 + pressurePhase) * (0.65 + 0.35 * t)
        + 0.04 * Math.sin(t * Math.PI * 3 + wavePhase);

      let taper = 1;
      if (t < 0.07) taper = lerp(0.84, 1, t / 0.07);
      if (t > 0.93) taper = lerp(1, 0.82, (t - 0.93) / 0.07);

      const w = width * pressure * taper;
      edgeLeft = edgeLeft * 0.45 + (rng() - 0.5) * 0.0027;
      edgeRight = edgeRight * 0.45 + (rng() - 0.5) * 0.0027;

      left.push({ x: centerX - w / 2 + edgeLeft, y });
      right.push({ x: centerX + w / 2 + edgeRight, y });
      centers.push({ x: centerX, w, y });
    }

    const last = centers[samples];
    const tipExt = 0.002 + rng() * 0.005;
    const tipL = {
      x: last.x - last.w * 0.28 + (rng() - 0.5) * 0.0015,
      y: -(length + 0.0015 + rng() * 0.002)
    };
    const tipC = {
      x: last.x + (rng() - 0.5) * 0.006,
      y: -(length + tipExt)
    };
    const tipR = {
      x: last.x + last.w * 0.28 + (rng() - 0.5) * 0.0015,
      y: -(length + 0.0015 + rng() * 0.002)
    };

    const outline = [...left, tipL, tipC, tipR, ...right.slice().reverse()];

    const streaks = [];
    const streakCount = 2 + Math.floor(rng() * 2);
    for (let i = 0; i < streakCount; i++) {
      const offset = (rng() - 0.5) * width * 0.55;
      const start = 0.12 + rng() * 0.28;
      const end = Math.min(0.97, start + 0.25 + rng() * 0.45);
      streaks.push({
        x1: offset,
        y1: -start * length,
        x2: offset + (rng() - 0.5) * 0.004,
        y2: -end * length,
        cx: offset + (rng() - 0.5) * 0.005,
        cy: -((start + end) / 2) * length,
        width: 0.0026 + rng() * 0.003,
        alpha: (0.10 + rng() * 0.12).toFixed(3)
      });
    }

    const specks = [];
    const speckCount = 2 + Math.floor(rng() * 2);
    for (let i = 0; i < speckCount; i++) {
      const t = 0.15 + rng() * 0.75;
      const base = centers[Math.min(samples, Math.round(t * samples))];
      const side = rng() > 0.5 ? 1 : -1;
      specks.push({
        x: base.x + side * (base.w / 2 + 0.002 + rng() * 0.006),
        y: -t * length,
        r: 0.0012 + rng() * 0.0016,
        alpha: (0.42 + rng() * 0.32).toFixed(3)
      });
    }

    const rag = Array.from({ length: 5 }, () => (rng() - 0.5) * 0.010);

    const stroke = { length, width, outline, streaks, specks, rag };
    this._cache.set(cacheKey, stroke);
    return stroke;
  }

  _paintStroke(ctx, stroke) {
    const points = stroke.outline;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) {
      ctx.lineTo(points[i].x, points[i].y);
    }
    ctx.closePath();
    ctx.fillStyle = '#0b0c0e';
    ctx.fill();

    // Dry-brush gaps: a few lighter bristle streaks inside the paint.
    ctx.save();
    ctx.clip();
    ctx.lineCap = 'round';
    for (const streak of stroke.streaks) {
      ctx.strokeStyle = `rgba(226, 230, 235, ${streak.alpha})`;
      ctx.lineWidth = streak.width;
      ctx.beginPath();
      ctx.moveTo(streak.x1, streak.y1);
      ctx.quadraticCurveTo(streak.cx, streak.cy, streak.x2, streak.y2);
      ctx.stroke();
    }
    ctx.restore();

    for (const speck of stroke.specks) {
      ctx.fillStyle = `rgba(11, 12, 14, ${speck.alpha})`;
      ctx.beginPath();
      ctx.arc(speck.x, speck.y, speck.r, 0, TAU);
      ctx.fill();
    }
  }

  _clipPaintFront(ctx, stroke, front) {
    const halfWidth = stroke.width * 1.9;
    const rag = stroke.rag;
    ctx.beginPath();
    ctx.moveTo(-halfWidth, 0.03);
    for (let i = 0; i < 5; i++) {
      const x = -halfWidth + (halfWidth * 2) * (i / 4);
      const y = -(front + 0.002 + Math.max(0, rag[i]) + (i % 2) * 0.0018);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(halfWidth, 0.03);
    ctx.closePath();
  }

  _clipEraseBack(ctx, stroke, cut) {
    const halfWidth = stroke.width * 1.9;
    const rag = stroke.rag;
    const beyond = -(stroke.length + 0.08);
    ctx.beginPath();
    ctx.moveTo(-halfWidth, -(cut + rag[4]));
    for (let i = 1; i < 5; i++) {
      const x = -halfWidth + (halfWidth * 2) * (i / 4);
      const jitter = rag[4 - i] * 0.9 + (i % 2 ? 0.002 : -0.0015);
      ctx.lineTo(x, -(cut + jitter));
    }
    ctx.lineTo(halfWidth, beyond);
    ctx.lineTo(-halfWidth, beyond);
    ctx.closePath();
  }

  _drawSmudges(ctx, stroke, cut) {
    const count = 3;
    for (let i = 0; i < count; i++) {
      const side = (i - 1) * stroke.width * 0.72;
      const start = -(cut - 0.002);
      const length = 0.028 + i * 0.008;
      const end = start - length;
      ctx.strokeStyle = `rgba(64, 70, 80, ${clamp(0.11 - i * 0.024, 0.02, 0.12)})`;
      ctx.lineWidth = stroke.width * 0.16;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(side, start);
      ctx.quadraticCurveTo(side * 0.7 + (i - 1) * 0.003, (start + end) / 2, side * 0.55, end);
      ctx.stroke();
    }
  }
}
