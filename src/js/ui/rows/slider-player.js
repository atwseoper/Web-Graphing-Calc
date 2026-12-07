// The ▷ button of a slider row (D39, moved out of ui/expr-list.js in Phase 14b): playing
// moves the value back and forth across the slider's range, a step at a time, until it is
// paused, the row stops being a slider, or the page is hidden. The steps are worked out in
// expr/row-fields.js (sliderPlayStep).
import { ICONS } from '../icons.js';
import { valueText } from '../../expr/slider.js';
import { sliderPlayStep } from '../../expr/row-fields.js';

// els: row id -> the row's elements (e.range, e.slider, e.sliderName, e.playBtn).
export function createSliderPlayer({ els, rowById, updateRow }) {
  const players = new Map(); // row id -> { raf, pos, dir, last }

  function renderButton(e, id) {
    const on = players.has(id);
    if (e.playBtn.dataset.state === String(on)) return;
    e.playBtn.dataset.state = String(on);
    e.playBtn.innerHTML = on ? ICONS.pause : ICONS.play;
    e.playBtn.setAttribute('aria-pressed', String(on));
    e.playBtn.setAttribute('aria-label', on ? 'Pause' : 'Play: move the slider back and forth');
  }

  function stop(id) {
    const p = players.get(id);
    if (!p) return;
    cancelAnimationFrame(p.raf);
    players.delete(id);
    const e = els.get(id);
    if (e) renderButton(e, id);
  }

  function toggle(id) {
    if (players.has(id)) {
      stop(id);
      return;
    }
    const e = els.get(id);
    if (!e || !e.sliderName) return;
    const p = { raf: 0, pos: Number(e.range.value), dir: 1, last: 0 };
    players.set(id, p);
    renderButton(e, id);
    const frame = (now) => {
      if (players.get(id) !== p) return;
      const el = els.get(id);
      if (!el || !el.sliderName || el.slider.hidden) {
        stop(id);
        return;
      }
      const lo = Number(el.range.min);
      const hi = Number(el.range.max);
      const step = Number(el.range.step) || (hi - lo) / 200;
      const v = sliderPlayStep(p, now, lo, hi, step);
      const text = `${el.sliderName} = ${valueText(v)}`;
      const row = rowById(id);
      if (row && row.text !== text) updateRow(id, { text });
      p.raf = requestAnimationFrame(frame);
    };
    p.raf = requestAnimationFrame(frame);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') for (const id of [...players.keys()]) stop(id);
  });

  return {
    toggle, stop, renderButton, isPlaying: (id) => players.has(id),
  };
}
