// Drawing for the photo digitiser (moved out of ui/digitiser.js in Phase 14b): the photo,
// the calibrated grid with its labels, the guide lines between reference markers, the
// markers and the digitised points; and the magnifier with its readout.
//
// d: the digitiser's shared state (see ui/digitiser.js).
import { setText, setHidden } from '../dom.js';
import { gridLines, REFS, REF_LABELS } from '../../data/digitise.js';
import { readoutText, loupePlacement } from '../../data/digitise-view.js';

export const COLORS = { x: '#2f6fed', y: '#d6336c', ref: '#f08c00', point: '#0ca678', error: '#e03131' };
export const refColor = (k) => (k[0] === 'x' ? COLORS.x : k[0] === 'y' ? COLORS.y : COLORS.ref);
export const LOUPE = 128; // css px

function marker(ctx, s, color, { label = '', ring = false, faint = false, error = false } = {}) {
  ctx.save();
  ctx.globalAlpha = faint ? 0.55 : 1;
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  const cross = () => {
    ctx.beginPath();
    ctx.moveTo(s.x - 14, s.y); ctx.lineTo(s.x - 4, s.y);
    ctx.moveTo(s.x + 4, s.y); ctx.lineTo(s.x + 14, s.y);
    ctx.moveTo(s.x, s.y - 14); ctx.lineTo(s.x, s.y - 4);
    ctx.moveTo(s.x, s.y + 4); ctx.lineTo(s.x, s.y + 14);
    ctx.stroke();
  };
  cross();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = error ? COLORS.error : color;
  cross();
  ctx.beginPath();
  ctx.arc(s.x, s.y, ring ? 10 : 7, 0, Math.PI * 2);
  ctx.lineWidth = ring ? 3 : 2;
  ctx.stroke();
  if (label) {
    ctx.font = '600 13px system-ui, sans-serif';
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(255,255,255,0.92)';
    ctx.fillStyle = error ? COLORS.error : color;
    ctx.strokeText(label, s.x + 12, s.y - 10);
    ctx.fillText(label, s.x + 12, s.y - 10);
  }
  ctx.restore();
}

// A digitised point: a ring with a fine centre, so the photo's own mark shows through.
function dot(ctx, s, sel) {
  const r = sel ? 9 : 6;
  ctx.save();
  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.beginPath(); ctx.arc(s.x, s.y, r, 0, Math.PI * 2); ctx.stroke();
  ctx.lineWidth = sel ? 3 : 2;
  ctx.strokeStyle = COLORS.point;
  ctx.beginPath(); ctx.arc(s.x, s.y, r, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = COLORS.point;
  ctx.beginPath(); ctx.arc(s.x, s.y, 1.5, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
}

// Draws the photo, grid and markers with the view v, on a canvas w × h css px.
export function drawScene(d, ctx, v, w, hgt, { labels = true } = {}) {
  const { source, cal, method, points } = d;
  const S = (p) => ({ x: p.px * v.k + v.tx, y: p.py * v.k + v.ty });
  ctx.fillStyle = '#2a2d33';
  ctx.fillRect(0, 0, w, hgt);
  if (!source) return;
  ctx.save();
  ctx.translate(v.tx, v.ty);
  ctx.scale(v.k, v.k);
  // Pixels stay sharp when zoomed right in, so their edges can be aimed at.
  ctx.imageSmoothingEnabled = v.k < 3;
  ctx.drawImage(source, 0, 0);
  ctx.restore();

  if (cal.ok && d.showGrid) {
    ctx.save();
    // The grid only covers the photo.
    const ix0 = Math.max(0, v.tx); const iy0 = Math.max(0, v.ty);
    const ix1 = Math.min(w, v.tx + source.width * v.k); const iy1 = Math.min(hgt, v.ty + source.height * v.k);
    ctx.beginPath();
    ctx.rect(ix0, iy0, ix1 - ix0, iy1 - iy0);
    ctx.clip();
    ctx.lineWidth = 1;
    ctx.font = '11px system-ui, sans-serif';
    for (const line of gridLines(cal.map, source.width, source.height)) {
      ctx.strokeStyle = line.axis === 'x' ? 'rgba(47,111,237,0.55)' : 'rgba(214,51,108,0.55)';
      ctx.beginPath();
      line.points.forEach(([px, py], i) => {
        const s = S({ px, py });
        if (i) ctx.lineTo(s.x, s.y); else ctx.moveTo(s.x, s.y);
      });
      ctx.stroke();
      if (!labels) continue;
      // Label each line where it is lowest (x) or furthest left (y) on screen.
      let best = null;
      for (const [px, py] of line.points) {
        const s = S({ px, py });
        if (s.x < ix0 + 14 || s.x > ix1 - 14 || s.y < iy0 + 12 || s.y > iy1 - 4) continue;
        if (!best || (line.axis === 'x' ? s.y > best.y : s.x < best.x)) best = s;
      }
      if (best) {
        const tw = ctx.measureText(line.label).width;
        const lx = line.axis === 'x' ? best.x - tw / 2 : best.x + 3;
        const ly = line.axis === 'x' ? best.y - 4 : best.y - 3;
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.fillRect(lx - 2, ly - 10, tw + 4, 13);
        ctx.fillStyle = line.axis === 'x' ? '#1c4fc4' : '#a61e4d';
        ctx.fillText(line.label, lx, ly);
      }
    }
    ctx.restore();
  }

  const pos = d.refPos[method];
  const errRefs = !cal.ok ? cal.refs || [] : [];
  const calibrating = d.step === 'calibrate';
  // Guide lines between reference points: the two axes, the ruler, the four-sided shape.
  ctx.save();
  ctx.setLineDash([6, 5]);
  ctx.lineWidth = 1.5;
  const seg = (a, b, color) => {
    if (!a || !b) return;
    const sa = S(a); const sb = S(b);
    ctx.strokeStyle = color;
    ctx.globalAlpha = calibrating ? 0.9 : 0.4;
    ctx.beginPath(); ctx.moveTo(sa.x, sa.y); ctx.lineTo(sb.x, sb.y); ctx.stroke();
  };
  if (method === 'axes') { seg(pos.x1, pos.x2, COLORS.x); seg(pos.y1, pos.y2, COLORS.y); }
  if (method === 'length') seg(pos.o, pos.p, COLORS.ref);
  if (method === 'four') { seg(pos.p1, pos.p2, COLORS.ref); seg(pos.p2, pos.p3, COLORS.ref); seg(pos.p3, pos.p4, COLORS.ref); seg(pos.p4, pos.p1, COLORS.ref); }
  ctx.restore();

  for (const k of REFS[method]) {
    if (!pos[k]) continue;
    marker(ctx, S(pos[k]), refColor(k), {
      label: labels ? REF_LABELS[k] : '', ring: calibrating && k === d.active, faint: !calibrating, error: calibrating && errRefs.includes(k),
    });
  }
  if (!calibrating || points.length) {
    points.forEach((p, i) => dot(ctx, S(p), !calibrating && i === d.selected));
  }
}

// Magnifier: the area around image point p, four times the current zoom, beside the
// finger at screen point (fx, fy). d.loupe, d.loupeText, d.loupeBox: its elements.
export function showLoupe(d, p, fx, fy, touch) {
  const { loupe } = d;
  const dpr = window.devicePixelRatio || 1;
  if (loupe.width !== LOUPE * dpr) { loupe.width = LOUPE * dpr; loupe.height = LOUPE * dpr; }
  const k = Math.max(d.view.k * 4, 1.5);
  const v = { k, tx: LOUPE / 2 - p.px * k, ty: LOUPE / 2 - p.py * k };
  const ctx = loupe.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawScene(d, ctx, v, LOUPE, LOUPE, { labels: false });
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 3;
  const c = LOUPE / 2;
  ctx.beginPath();
  ctx.moveTo(c - 18, c); ctx.lineTo(c - 4, c); ctx.moveTo(c + 4, c); ctx.lineTo(c + 18, c);
  ctx.moveTo(c, c - 18); ctx.lineTo(c, c - 4); ctx.moveTo(c, c + 4); ctx.lineTo(c, c + 18);
  ctx.stroke();
  ctx.strokeStyle = '#e03131';
  ctx.lineWidth = 1;
  ctx.stroke();
  // Readout of the value under the crosshair, once calibrated.
  const text = readoutText(d.cal, p);
  setText(d.loupeText, text);
  setHidden(d.loupeText, !text);
  const { left, top } = loupePlacement(fx, fy, touch, d.stageW, LOUPE);
  d.loupeBox.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
  d.loupeBox.hidden = false;
}

export function hideLoupe(d) {
  d.loupeBox.hidden = true;
}
