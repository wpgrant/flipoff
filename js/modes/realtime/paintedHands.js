const TAU = Math.PI * 2;

export const MINUTE_LENGTH = 0.72;
export const HOUR_LENGTH = 0.37;
export const MINUTE_WIDTH = 0.046;
export const HOUR_WIDTH = 0.056;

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
 * hour it represents), so the same wet strokes that are painted during the
 * transition are the ones that stay on the glass until they get wiped away.
 * A hand may have one, two or three overlapping brush passes.
 */
export class HandPainter {
  constructor() {
    this._cache = new Map();
    this._hub = this._buildHub();
  }

  passCount(kind, key) {
    const roll = hashString(`passes:${kind}:${key}`) % 100;
    if (roll < 30) return 1;
    if (roll < 76) return 2;
    return 3;
  }

  drawHand(ctx, entry) {
    const stroke = this._getStroke(entry.kind, entry.key);
    const layers = stroke.layers;

    ctx.save();
    ctx.rotate(entry.angle);

    if (entry.mode === 'full') {
      for (const layer of layers) this._drawLayerFull(ctx, layer);
    } else if (entry.mode === 'partial') {
      const count = clamp(entry.count, 0, layers.length);
      for (let i = 0; i < count; i++) this._drawLayerFull(ctx, layers[i]);
    } else if (entry.mode === 'paint') {
      const pass = clamp(entry.pass, 0, layers.length);
      for (let i = 0; i < pass; i++) this._drawLayerFull(ctx, layers[i]);
      if (pass < layers.length && entry.front > 0.006) {
        this._drawLayerFront(ctx, layers[pass], entry.front);
      }
    } else if (entry.mode === 'erase') {
      if (entry.radius < stroke.length + 0.03) {
        for (const layer of layers) {
          this._drawLayerErased(ctx, layer, entry.radius);
        }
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
    const passCount = this.passCount(kind, key);
    const rng = createRng(hashString(`${kind}:${key}:strokes`));

    const layers = [];
    for (let i = 0; i < passCount; i++) {
      const isBase = i === 0;
      const layerWidth = width * (isBase ? 0.78 : 0.60 + rng() * 0.12);
      const layerLength = length * (isBase ? 1 : 0.965 + rng() * 0.05);
      const side = i === 1 ? 1 : -1;
      const offset = isBase ? (rng() - 0.5) * 0.004 : side * width * (0.11 + rng() * 0.07);
      const angleOffset = isBase ? 0 : side * (0.007 + rng() * 0.010);
      layers.push(this._makeLayer(layerWidth, layerLength, rng, offset, angleOffset));
    }

    const stroke = { length, width, layers, passCount };
    this._cache.set(cacheKey, stroke);
    return stroke;
  }

  _makeLayer(width, length, rng, offset, angleOffset) {
    const samples = 16;
    const wavePhase = rng() * TAU;
    const lateral = (rng() - 0.5) * 0.011;
    const pressurePhase = rng() * TAU;
    const pressureAmp = 0.10 + rng() * 0.10;

    const left = [];
    const right = [];
    const centers = [];
    let edgeLeft = 0;
    let edgeRight = 0;

    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      const y = -t * length;
      const centerX = offset + lateral * Math.sin(t * Math.PI * 1.1 + wavePhase);
      const pressure = 1
        + pressureAmp * Math.sin(t * Math.PI * 1.2 + pressurePhase) * (0.65 + 0.35 * t)
        + 0.045 * Math.sin(t * Math.PI * 3 + wavePhase);

      let taper = 1;
      if (t < 0.07) taper = lerp(0.86, 1, t / 0.07);
      if (t > 0.93) taper = lerp(1, 0.8, (t - 0.93) / 0.07);

      const w = width * pressure * taper;
      edgeLeft = edgeLeft * 0.45 + (rng() - 0.5) * 0.0032;
      edgeRight = edgeRight * 0.45 + (rng() - 0.5) * 0.0032;

      left.push({ x: centerX - w / 2 + edgeLeft, y });
      right.push({ x: centerX + w / 2 + edgeRight, y });
      centers.push({ x: centerX, w, y });
    }

    const last = centers[samples];
    const tipExt = 0.002 + rng() * 0.006;
    const tipL = {
      x: last.x - last.w * 0.28 + (rng() - 0.5) * 0.002,
      y: -(length + 0.0015 + rng() * 0.0025)
    };
    const tipC = {
      x: last.x + (rng() - 0.5) * 0.008,
      y: -(length + tipExt)
    };
    const tipR = {
      x: last.x + last.w * 0.28 + (rng() - 0.5) * 0.002,
      y: -(length + 0.0015 + rng() * 0.0025)
    };

    const outline = [...left, tipL, tipC, tipR, ...right.slice().reverse()];

    const streaks = [];
    const streakCount = 2 + Math.floor(rng() * 2);
    for (let i = 0; i < streakCount; i++) {
      const streakOffset = offset + (rng() - 0.5) * width * 0.58;
      const start = 0.12 + rng() * 0.28;
      const end = Math.min(0.97, start + 0.25 + rng() * 0.45);
      streaks.push({
        x1: streakOffset,
        y1: -start * length,
        x2: streakOffset + (rng() - 0.5) * 0.004,
        y2: -end * length,
        cx: streakOffset + (rng() - 0.5) * 0.005,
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
        x: base.x + side * (base.w / 2 + 0.002 + rng() * 0.007),
        y: -t * length,
        r: 0.0012 + rng() * 0.0018,
        alpha: (0.42 + rng() * 0.32).toFixed(3)
      });
    }

    // Stray bristles that escape the main body of the stroke.
    const whiskers = [];
    const whiskerCount = 2 + Math.floor(rng() * 2);
    for (let i = 0; i < whiskerCount; i++) {
      const side = rng() > 0.5 ? 1 : -1;
      const t = 0.38 + rng() * 0.56;
      const center = centers[Math.min(samples, Math.round(t * samples))];
      const startX = center.x + side * center.w * (0.34 + rng() * 0.14);
      const startY = -t * length;
      const extend = 0.014 + rng() * 0.050;
      whiskers.push({
        x1: startX,
        y1: startY,
        x2: startX + side * (0.004 + rng() * 0.013),
        y2: startY - extend,
        cx: startX + side * (0.001 + rng() * 0.006),
        cy: startY - extend * 0.5,
        width: 0.0022 + rng() * 0.0022,
        alpha: (0.34 + rng() * 0.28).toFixed(3)
      });
    }

    const rag = Array.from({ length: 5 }, () => (rng() - 0.5) * 0.011);

    return {
      length,
      width,
      outline,
      streaks,
      specks,
      whiskers,
      rag,
      angleOffset
    };
  }

  _paintStroke(ctx, layer) {
    const points = layer.outline;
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
    for (const streak of layer.streaks) {
      ctx.strokeStyle = `rgba(226, 230, 235, ${streak.alpha})`;
      ctx.lineWidth = streak.width;
      ctx.beginPath();
      ctx.moveTo(streak.x1, streak.y1);
      ctx.quadraticCurveTo(streak.cx, streak.cy, streak.x2, streak.y2);
      ctx.stroke();
    }
    ctx.restore();

    for (const speck of layer.specks) {
      ctx.fillStyle = `rgba(11, 12, 14, ${speck.alpha})`;
      ctx.beginPath();
      ctx.arc(speck.x, speck.y, speck.r, 0, TAU);
      ctx.fill();
    }

    ctx.lineCap = 'round';
    for (const whisker of layer.whiskers) {
      ctx.strokeStyle = `rgba(11, 12, 14, ${whisker.alpha})`;
      ctx.lineWidth = whisker.width;
      ctx.beginPath();
      ctx.moveTo(whisker.x1, whisker.y1);
      ctx.quadraticCurveTo(whisker.cx, whisker.cy, whisker.x2, whisker.y2);
      ctx.stroke();
    }
  }

  _drawLayerFull(ctx, layer) {
    ctx.save();
    ctx.rotate(layer.angleOffset);
    this._paintStroke(ctx, layer);
    ctx.restore();
  }

  _drawLayerFront(ctx, layer, front) {
    ctx.save();
    ctx.rotate(layer.angleOffset);
    ctx.save();
    this._clipPaintFront(ctx, layer, front);
    ctx.clip();
    this._paintStroke(ctx, layer);
    ctx.restore();
    ctx.restore();
  }

  _drawLayerErased(ctx, layer, cut) {
    if (cut >= layer.length + 0.03) return;
    ctx.save();
    ctx.rotate(layer.angleOffset);
    ctx.save();
    this._clipEraseBack(ctx, layer, cut);
    ctx.clip();
    this._paintStroke(ctx, layer);
    ctx.restore();
    ctx.restore();
  }

  _clipPaintFront(ctx, layer, front) {
    const halfWidth = layer.width * 2.0;
    const rag = layer.rag;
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

  _clipEraseBack(ctx, layer, cut) {
    const halfWidth = layer.width * 2.0;
    const rag = layer.rag;
    const beyond = -(layer.length + 0.09);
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
      const side = (i - 1) * stroke.width * 0.62;
      const start = -(cut - 0.002);
      const length = 0.028 + i * 0.008;
      const end = start - length;
      ctx.strokeStyle = `rgba(64, 70, 80, ${clamp(0.11 - i * 0.024, 0.02, 0.12)})`;
      ctx.lineWidth = stroke.width * 0.15;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(side, start);
      ctx.quadraticCurveTo(side * 0.7 + (i - 1) * 0.003, (start + end) / 2, side * 0.55, end);
      ctx.stroke();
    }
  }
}
