// The page's side of the drawing worker (Phase 16, D91): the pictures of rows that take
// long to draw (plot/picture.js: implicit curves, inequalities' regions, families), kept
// per row and asked of the worker when the row or the view changes. No DOM access, so it
// can be tested in Node with a fake worker client.
//
// get(row, r, index, vp, cell, frame) gives what to draw for a busy row now:
//   null   nothing yet (the first picture is on its way), or it can't be placed in this
//          view (an axis turned log or linear)
//   { bitmap, map, picture(), work, fresh, sameKey, fade }
// bitmap is the picture as the worker painted it (null where it couldn't, or for another
// pixel density), to be placed with map (plot/picture.js viewMap, CSS pixels) from the
// view it was sampled for; picture() gives the picture itself in this view's screen
// coordinates (worked out when first asked for: to paint it here, or to trace it), null
// when it isn't drawn (its Σ/Π work ran out, which work says). A picture that isn't fresh
// is the last one that arrived: sameKey says whether it is of the row as it is now (only
// the view changed), and fade whether the row's picture has been out of date for
// WORKING_MS (D84), so it is drawn faded and the row says "Working…" until it is up to
// date again (pictures that arrive meanwhile, for keys typed since, are drawn faded too,
// so the note doesn't flicker while typing outruns the worker). Nothing fades while the
// view is moving (frame.interacting), or for WORKING_MS after it stops.
//
// frame: { state, analysis, angleFactor, dpr, pw, ph, interacting, sync, keep }. With
// sync (no worker could be started, or an image is being exported) the picture is worked
// out on the page at once, as before Phase 16; keep: false leaves it out of the cache (an
// exported image is drawn at another pixel density).
import {
  samplePicture, unpackPicture, plainView, viewKey, viewMap, movePicture,
} from '../../plot/picture.js';
import { newWorkAccount, withWork } from '../../expr/work.js';
import { WORKING_MS } from '../working.js';

// A data set's columns (D_1.x, Phase 9a-2), as main.js finds them.
const COLUMN_REF = /[Dd](?:_\w+)?\.[xy]/;

// What a row's picture depends on, apart from the view: its own fields that the analysis
// reads, the definitions it uses (and the angle unit), where lists start counting, the data
// when it uses a data set's columns, and its colour (the worker paints the picture in
// it). Typing into an unrelated row leaves it alone. dataId: a number that changes when
// the data sets do.
export function pictureKey(row, index, analysis, settings, dataId) {
  const own = JSON.stringify([row.text, !!row.sequence, row.domainMin || '', row.domainMax || '', row.color]);
  const deps = analysis.rowDependencyKey(index);
  const key = `${own}|${deps}|${settings && settings.listIndex === '0' ? 0 : 1}`;
  return COLUMN_REF.test(key) ? `${key}|d${dataId}` : key;
}

export function createPictures({
  client, now = () => Date.now(), onChange = () => {}, schedule = (fn, ms) => setTimeout(fn, ms), unschedule = (t) => clearTimeout(t),
}) {
  const shown = new Map(); // row id -> { key, vk, vp, dpr, pic, bitmap, work, seq }
  const asked = new Map(); // row id -> { key, vk, seq }: the latest picture asked for
  const since = new Map(); // row id -> when its picture went out of date (or the view last moved)
  let nextSeq = 1;
  let timer = 0;

  // Numbers for analyses (the worker keeps its analysis while the number is the same) and
  // for data sets; and keys, per analysis and row.
  const aids = new WeakMap();
  let nextAid = 1;
  const dataIds = new WeakMap();
  let nextDataId = 1;
  const keyCache = new WeakMap(); // analysis -> Map(row id -> { row, index, settings, data, key })
  const usesData = new WeakMap(); // analysis -> bool

  const aidOf = (analysis) => {
    if (!aids.has(analysis)) aids.set(analysis, nextAid++);
    return aids.get(analysis);
  };
  const dataIdOf = (data) => {
    if (!data || typeof data !== 'object') return 0;
    if (!dataIds.has(data)) dataIds.set(data, nextDataId++);
    return dataIds.get(data);
  };
  function keyOf(row, index, analysis, state) {
    let m = keyCache.get(analysis);
    if (!m) {
      m = new Map();
      keyCache.set(analysis, m);
    }
    const hit = m.get(row.id);
    if (hit && hit.row === row && hit.index === index && hit.settings === state.settings && hit.data === state.data) return hit.key;
    const key = pictureKey(row, index, analysis, state.settings, dataIdOf(state.data));
    m.set(row.id, {
      row, index, settings: state.settings, data: state.data, key,
    });
    return key;
  }
  function needsData(analysis, state) {
    if (!usesData.has(analysis)) usesData.set(analysis, state.rows.some((r) => typeof r.text === 'string' && COLUMN_REF.test(r.text)));
    return usesData.get(analysis);
  }

  // Redraw once a picture that is still out of date has waited WORKING_MS, to fade it.
  function arm() {
    unschedule(timer);
    timer = schedule(() => {
      timer = 0;
      onChange();
    }, WORKING_MS + 20);
  }

  function forget(id) {
    const s = shown.get(id);
    if (s && s.bitmap && s.bitmap.close) s.bitmap.close();
    shown.delete(id);
  }

  function receive(id, seq, key, vk, vp, dpr, answer) {
    const s = shown.get(id);
    const a = asked.get(id);
    // Older than what is shown, or asked for and then not wanted after all (the row went
    // back to what is shown): let it go.
    if ((s && s.seq > seq) || (a && seq > a.seq)) {
      if (answer && answer.bitmap && answer.bitmap.close) answer.bitmap.close();
      return;
    }
    const ok = answer && !answer.error;
    forget(id);
    shown.set(id, {
      key,
      vk,
      vp,
      dpr,
      pic: ok && answer.picture ? unpackPicture(answer.picture) : null,
      bitmap: ok && answer.bitmap ? answer.bitmap : null,
      work: ok && answer.work ? answer.work : { exceeded: false, tooMany: false },
      seq,
    });
    if (a && a.seq === seq) since.delete(id);
    onChange();
  }

  function request(row, index, key, vk, vp, cell, frame) {
    const seq = nextSeq++;
    asked.set(row.id, { key, vk, seq });
    const { state, analysis } = frame;
    const view = plainView(vp);
    const job = {
      kind: 'draw',
      rows: state.rows,
      settings: state.settings,
      data: needsData(analysis, state) ? state.data : null,
      aid: aidOf(analysis),
      index,
      vp: view,
      cell,
      paint: frame.pw > 0 && frame.ph > 0 ? {
        color: row.color, dpr: frame.dpr, pw: frame.pw, ph: frame.ph,
      } : null,
    };
    client.run(`draw:${row.id}`, job, (answer) => receive(row.id, seq, key, vk, view, frame.dpr, answer));
  }

  // What get() gives for entry s, placed in view vp.
  function placed(s, vp, vk, extra) {
    const same = s.vk === vk;
    const map = same ? { ax: 1, bx: 0, ay: 1, by: 0 } : viewMap(s.vp, vp);
    if (!map) return null;
    let moved;
    return {
      bitmap: s.bitmap,
      map,
      picture() {
        if (moved === undefined) moved = !s.pic || same ? s.pic : movePicture(s.pic, s.vp, vp);
        return moved;
      },
      work: s.work,
      ...extra,
    };
  }

  function get(row, r, index, vp, cell, frame) {
    const key = keyOf(row, index, frame.analysis, frame.state);
    const vk = viewKey(vp, cell, frame.dpr || 1);
    const s = shown.get(row.id);
    if (s && s.key === key && s.vk === vk) {
      since.delete(row.id);
      const a = asked.get(row.id);
      if (a && (a.key !== key || a.vk !== vk)) {
        // Back to what is shown (a key typed and deleted): the picture asked for since
        // isn't wanted, and mustn't replace this one when it comes.
        client.cancel(`draw:${row.id}`);
        asked.set(row.id, { key, vk, seq: s.seq });
      }
      return placed(s, vp, vk, { fresh: true, sameKey: true, fade: false });
    }
    if (frame.sync) {
      const acct = newWorkAccount();
      const pic = withWork(acct, () => samplePicture(r, vp, frame.angleFactor, cell));
      const entry = {
        key,
        vk,
        vp: plainView(vp),
        dpr: frame.dpr || 1,
        pic: acct.exceeded ? null : pic,
        bitmap: null,
        work: { exceeded: acct.exceeded, tooMany: acct.tooMany },
        seq: nextSeq++,
      };
      if (frame.keep !== false) {
        forget(row.id);
        shown.set(row.id, entry);
        asked.delete(row.id);
        since.delete(row.id);
      }
      return placed(entry, vp, vk, { fresh: true, sameKey: true, fade: false });
    }
    const a = asked.get(row.id);
    if (!a || a.key !== key || a.vk !== vk) {
      if (!since.has(row.id)) since.set(row.id, now());
      request(row, index, key, vk, vp, cell, frame);
      arm();
    }
    if (frame.interacting) since.set(row.id, now());
    if (!s) return null;
    const t = since.get(row.id);
    const out = placed(s, vp, vk, {
      fresh: false, sameKey: s.key === key, fade: !frame.interacting && t !== undefined && now() - t >= WORKING_MS,
    });
    // A bitmap painted for another pixel density isn't used (the picture is painted here).
    if (out && s.dpr !== (frame.dpr || 1)) out.bitmap = null;
    return out;
  }

  // After a frame: rows no longer drawn from pictures (hidden, in error, or turned into
  // another kind of row) stop asking; rows that went (deleted, or drawn another way) lose
  // their pictures. busyIds: rows drawn from pictures this frame; keepIds: rows whose
  // pictures are kept for when they are drawn again (hidden or in error for now).
  function endFrame(busyIds, keepIds) {
    for (const id of [...asked.keys()]) {
      if (busyIds.has(id)) continue;
      client.cancel(`draw:${id}`);
      asked.delete(id);
      since.delete(id);
    }
    for (const id of [...shown.keys()]) if (!busyIds.has(id) && !keepIds.has(id)) forget(id);
  }

  // Rows whose picture has been out of date long enough to say "Working…".
  function working(interacting = false) {
    const out = new Set();
    if (interacting) return out;
    const t = now();
    for (const [id, s] of since) if (asked.has(id) && t - s >= WORKING_MS) out.add(id);
    return out;
  }

  return { get, endFrame, working };
}
