// Pictures of the rows that take long to draw (Phase 16, D91): implicit curves, the shaded
// regions of inequalities that aren't solved for y or x, and families of curves. They are
// sampled in the drawing worker (worker/jobs.js), and painted there too, so typing,
// panning and zooming never wait for them: the page only places the painted image. Pure
// module – no DOM access (painting takes a canvas context, which a worker has too).
//
// A picture is plain data in screen coordinates of the view it was sampled for:
//   { kind: 'implicit', lines }
//   { kind: 'region', rects, edges: [{ lines, strict }] }      (an inequality)
//   { kind: 'family', members: [lines…], discrete: [bool…] }
// where lines are [{ x, y, t }] as plot/sample.js gives them and rects are [sx, sy, w, h]
// as regionRects gives them. paintPicture draws one onto a canvas. packPicture turns one
// into typed arrays that can be moved to the page without copying, and unpackPicture gives
// it back (the arrays are typed then, which everything that reads lines accepts). viewMap
// and movePicture place one in another view of the same axes, so a picture follows a pan
// or a pinch until the new one arrives.
import { toScreen } from './viewport.js';
import {
  sampleCartesian, sampleCartesianX, sampleParametric, samplePolar,
} from './sample.js';
import { contour, regionRects } from './implicit.js';
import {
  stemPoints, familyShade, baselineY, FILL_EDGE,
} from './marks.js';
import { drawLines, drawScatter } from './render.js';

export const REGION_ALPHA = 0.16; // shading of inequalities
export const STRICT_DASH = [8, 6]; // edges of < and > regions are dashed, like on paper

// Grid cells, in px, for implicit curves and regions: finer once the view is still.
export const CELL = 4;
export const MOVING_CELL = 8;

// Is this row's result drawn from a picture? Implicit curves and the general form of an
// inequality are sampled on a grid, and a family draws up to 50 curves: those can take
// long enough to hold up typing (D90). An inequality solved for y or x is filled from
// one curve, which is quick.
export function isBusy(r) {
  if (!r) return false;
  if (r.kind === 'implicit' || r.kind === 'family') return true;
  return r.kind === 'inequality' && r.form !== 'y' && r.form !== 'x';
}

// One curve of a row as lines in screen coordinates (stems for discrete distributions and
// sequences, one point for a point).
export function sampleResult(r, vp, angleFactor, cell = CELL) {
  switch (r.kind) {
    case 'cartesian':
    case 'function': return r.discrete || r.asSequence ? stemPoints(r.f, vp) : sampleCartesian(r.f, vp);
    case 'sequence': return stemPoints(r.f, vp, r.lowest);
    case 'cartesian-x': return sampleCartesianX(r.f, vp);
    case 'parametric': return sampleParametric(r.fx, r.fy, r.domain.min, r.domain.max, vp);
    case 'polar': return samplePolar(r.f, r.domain.min, r.domain.max, vp, angleFactor);
    case 'implicit': return contour(r.F, vp, { cell });
    case 'point': {
      const [sx, sy] = toScreen(vp, r.x, r.y);
      return Number.isFinite(sx) && Number.isFinite(sy) ? [{ x: [sx], y: [sy], t: [0] }] : [];
    }
    default: return [];
  }
}

// The picture of a busy row (isBusy) in view vp. Work it out inside the row's round of
// Σ/Π work (expr/work.js): it is only drawn if the round didn't run out.
export function samplePicture(r, vp, angleFactor, cell = CELL) {
  if (r.kind === 'implicit') return { kind: 'implicit', lines: contour(r.F, vp, { cell }) };
  if (r.kind === 'family') {
    return {
      kind: 'family',
      members: r.members.map((m) => sampleResult(m, vp, angleFactor, cell)),
      discrete: r.members.map((m) => !!m.discrete),
    };
  }
  // Shade grid cells where the test holds, then draw each comparison's edge where the
  // other comparisons hold.
  const rects = regionRects(r.test, vp, { cell });
  const edges = r.edges.map((edge, k) => {
    const keep = r.edges.length > 1 ? (x, y) => r.testExcept(k, x, y) : null;
    return { lines: contour(edge.F, vp, { cell, keep }), strict: !!edge.strict };
  });
  return { kind: 'region', rects, edges };
}

// ---- painting ------------------------------------------------------------------------------

// Stems from the axis (the bottom edge on a log y axis) to each point, with dots when
// there is room: discrete distributions (Phase 7b) and a family's discrete members.
export function paintStems(ctx, vp, all, color, alpha = 1) {
  // Zero-height stems (outside the distribution's support) stay traceable but aren't drawn.
  const points = all.filter((p) => Math.abs(p.y[0] - baselineY(vp)) > 0.5);
  if (!points.length) return;
  const base = baselineY(vp);
  const spacing = all.length > 1 ? Math.abs(all[1].x[0] - all[0].x[0]) : Infinity;
  const stems = points.map((p) => ({ x: [p.x[0], p.x[0]], y: [Number.isFinite(base) ? base : vp.height + FILL_EDGE, p.y[0]] }));
  drawLines(ctx, stems, color, spacing < 4 ? 1 : 2, alpha < 1 ? { alpha } : undefined);
  if (spacing >= 6) {
    const r = spacing >= 14 ? 4 : 2.5;
    drawScatter(ctx, points.map((p) => p.x[0]), points.map((p) => p.y[0]), color, { radius: r, alpha });
  }
}

// Paint a picture sampled for view vp in the row's colour (a family in shades of it).
// alpha < 1: the picture is waiting for a newer one.
export function paintPicture(ctx, vp, pic, color, alpha = 1) {
  const fade = alpha < 1 ? { alpha } : undefined;
  if (pic.kind === 'implicit') {
    drawLines(ctx, pic.lines, color, 2.5, fade);
    return;
  }
  if (pic.kind === 'family') {
    const n = pic.members.length;
    pic.members.forEach((lines, k) => {
      const shade = familyShade(color, k, n);
      if (pic.discrete[k]) paintStems(ctx, vp, lines, shade, alpha);
      else drawLines(ctx, lines, shade, 2.5, fade);
    });
    return;
  }
  ctx.save();
  ctx.fillStyle = color;
  ctx.globalAlpha = REGION_ALPHA * alpha;
  ctx.beginPath();
  for (const [x, y, w, hgt] of pic.rects) ctx.rect(x, y, w, hgt);
  ctx.fill();
  ctx.restore();
  for (const edge of pic.edges) {
    const dash = edge.strict ? STRICT_DASH : null;
    drawLines(ctx, edge.lines, color, 2.5, alpha < 1 ? { dash, alpha } : { dash });
  }
}

// ---- moving a picture between the page and the worker ------------------------------------

function packLines(lines, transfer) {
  let n = 0;
  for (const l of lines) n += l.x.length;
  const x = new Float64Array(n);
  const y = new Float64Array(n);
  const t = new Float64Array(n);
  const starts = new Int32Array(lines.length + 1);
  let k = 0;
  lines.forEach((l, i) => {
    starts[i] = k;
    x.set(l.x, k);
    y.set(l.y, k);
    if (l.t) t.set(l.t, k);
    k += l.x.length;
  });
  starts[lines.length] = k;
  transfer.push(x.buffer, y.buffer, t.buffer, starts.buffer);
  return {
    x, y, t, starts,
  };
}

function unpackLines(p) {
  const out = [];
  for (let i = 0; i + 1 < p.starts.length; i++) {
    const a = p.starts[i];
    const b = p.starts[i + 1];
    out.push({ x: p.x.subarray(a, b), y: p.y.subarray(a, b), t: p.t.subarray(a, b) });
  }
  return out;
}

// { packed, transfer }: the picture as typed arrays, and their buffers to hand over.
export function packPicture(pic) {
  const transfer = [];
  let packed;
  if (pic.kind === 'implicit') packed = { kind: 'implicit', lines: packLines(pic.lines, transfer) };
  else if (pic.kind === 'family') {
    packed = { kind: 'family', members: pic.members.map((m) => packLines(m, transfer)), discrete: pic.discrete.slice() };
  } else {
    const rects = new Float64Array(pic.rects.length * 4);
    pic.rects.forEach((q, i) => rects.set(q, i * 4));
    transfer.push(rects.buffer);
    packed = { kind: 'region', rects, edges: pic.edges.map((e) => ({ lines: packLines(e.lines, transfer), strict: e.strict })) };
  }
  return { packed, transfer };
}

export function unpackPicture(p) {
  if (p.kind === 'implicit') return { kind: 'implicit', lines: unpackLines(p.lines) };
  if (p.kind === 'family') return { kind: 'family', members: p.members.map(unpackLines), discrete: p.discrete };
  const rects = [];
  for (let i = 0; i + 3 < p.rects.length; i += 4) rects.push([p.rects[i], p.rects[i + 1], p.rects[i + 2], p.rects[i + 3]]);
  return { kind: 'region', rects, edges: p.edges.map((e) => ({ lines: unpackLines(e.lines), strict: e.strict })) };
}

// ---- views ------------------------------------------------------------------------------

// The fields of a view (a viewport can carry others), for sending to the worker.
export function plainView(vp) {
  return {
    width: vp.width, height: vp.height, cx: vp.cx, cy: vp.cy, scaleX: vp.scaleX, scaleY: vp.scaleY, logX: !!vp.logX, logY: !!vp.logY,
  };
}

// A string that is the same exactly when two views, grid cells and pixel densities are.
export function viewKey(vp, cell, dpr = 1) {
  return [vp.width, vp.height, vp.cx, vp.cy, vp.scaleX, vp.scaleY, vp.logX ? 1 : 0, vp.logY ? 1 : 0, cell, dpr].join(',');
}

// The screen map from view `from` to view `to`, per axis: s' = a·s + b (CSS pixels; in
// device pixels, b is times the pixel density). Null when the axes differ (a log axis
// turned linear): a picture can't be moved between those.
export function viewMap(from, to) {
  if (!!from.logX !== !!to.logX || !!from.logY !== !!to.logY) return null;
  const ax = to.scaleX / from.scaleX;
  const ay = to.scaleY / from.scaleY;
  if (!(ax > 0) || !(ay > 0) || !Number.isFinite(ax) || !Number.isFinite(ay)) return null;
  return {
    ax,
    bx: to.width / 2 - (from.width / 2) * ax + (from.cx - to.cx) * to.scaleX,
    ay,
    by: to.height / 2 - (from.height / 2) * ay - (from.cy - to.cy) * to.scaleY,
  };
}

function moveLines(lines, m) {
  return lines.map((l) => {
    const n = l.x.length;
    const x = new Float64Array(n);
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      x[i] = m.ax * l.x[i] + m.bx;
      y[i] = m.ay * l.y[i] + m.by;
    }
    return { x, y, t: l.t };
  });
}

// The picture sampled for view `from`, placed in view `to` (stretched where the scale
// changed). Null if it can't be (see viewMap).
export function movePicture(pic, from, to) {
  const m = viewMap(from, to);
  if (!m) return null;
  if (m.ax === 1 && m.bx === 0 && m.ay === 1 && m.by === 0) return pic;
  if (pic.kind === 'implicit') return { kind: 'implicit', lines: moveLines(pic.lines, m) };
  if (pic.kind === 'family') return { kind: 'family', members: pic.members.map((l) => moveLines(l, m)), discrete: pic.discrete };
  return {
    kind: 'region',
    rects: pic.rects.map(([x, y, w, h]) => [m.ax * x + m.bx, m.ay * y + m.by, m.ax * w, m.ay * h]),
    edges: pic.edges.map((e) => ({ lines: moveLines(e.lines, m), strict: e.strict })),
  };
}
