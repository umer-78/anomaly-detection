// The page: a strip chart of the readings, seven detectors over it, the same readings folded into days, and a server to break.
import {
  $,
  h,
  clamp,
  still,
  css,
  onTheme,
  sharp,
  onResize,
  onSeen,
  tip,
  lineChart,
  stage,
  tween,
  dropFile,
  download,
  load as fetchData,
} from './viz.js';
import {
  DETECTORS,
  FAULTS,
  PyRandom,
  adjust,
  counts,
  cutoff,
  findPeriod,
  judge,
  readMetric,
  reading,
  run,
  segments,
} from './anomaly.js';
import { animate, spring, stagger } from './motion.js';

const IDS = Object.keys(DETECTORS);
const n0 = (v) => Math.round(v).toLocaleString('en-US');
const n2 = (v) => v.toFixed(2);
const phone = matchMedia('(max-width: 760px)').matches;
const KIND = { spike: 'Traffic spike', dip: 'Outage', variance: 'Noisy stretch', level_shift: 'Step up' };
const say = (el, ...parts) => $(el).replaceChildren(...parts.filter((p) => p !== null && p !== false));
const hit = (t) => h('mark', {}, t);
const seg = (el, items, get, set) => {
  const draw = () =>
    $(el).replaceChildren(
      ...items.map(([v, t]) =>
        h(
          'button',
          {
            type: 'button',
            'aria-pressed': String(get() === v),
            onclick: () => {
              set(v);
              draw();
            },
          },
          t,
        ),
      ),
    );
  draw();
  return draw;
};
const plural = (n, one, many = `${one}s`) => `${n0(n)} ${n === 1 ? one : many}`;

// ── state ──
const state = {
  metric: null,
  own: false,
  pick: 'seasonal',
  q: 0.98,
  period: 24,
  week: false,
  runs: {},
  seen: {},
  start: 0,
  view: [0, 1],
  want: [0, 1],
};
const label = (i) => {
  const t = state.metric.time[state.start + i];
  return Number.isFinite(t)
    ? new Date(t).toLocaleString('en-GB', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'UTC',
      })
    : `Reading ${n0(state.start + i + 1)}`;
};
const values = () => state.metric.values.slice(state.start);
const labels = () => state.metric.labels.slice(state.start);
const graded = () => labels().some(Boolean);
const seasonLength = () => (state.week ? state.period * 7 : state.period);

function learn(metric, own) {
  state.metric = metric;
  state.own = own;
  const n = metric.values.length;
  const half = Math.floor(n / 2);
  const found = own ? findPeriod(metric.values) : 24;
  state.period = own ? (found && found % 168 === 0 && found >= 168 ? 24 : found || 24) : 24;
  state.week = false;
  // labelled files are judged on the half nobody learned from; without labels every reading is worth showing
  state.start = metric.labels.slice(half).some(Boolean) ? half : 0;
  for (const id of IDS) fit(id);
  state.view = [0, values().length - 1];
  state.want = [...state.view];
  state.pick = 'seasonal';
  decide();
  drawViews();
  drawSeason();
  fold();
}
function fit(id) {
  const all = state.metric.values;
  const half = Math.floor(all.length / 2);
  const options = {
    seasonal: { period: seasonLength() },
    forest: { window: Math.max(1, Math.min(48, state.period >> 1)) },
  }[id];
  state.runs[id] = run(id, all.slice(0, half), values(), options);
}
function decide() {
  const L = labels();
  for (const id of IDS) state.seen[id] = judge(state.runs[id], L, state.q);
  $('#qV').textContent = `${+(100 - state.q * 100).toFixed(1)}%`;
  drawLanes();
  speak();
  drawAlarms();
  paint();
}

// ── the strip chart ──
const strip = $('#strip');
let hover = null;
let sliding = null;
function paper(c, W, H) {
  c.strokeStyle = String(css('--accent', 0.13));
  c.lineWidth = 1;
  c.beginPath();
  for (let y = 0.5; y < H; y += 14) {
    c.moveTo(0, y);
    c.lineTo(W, y);
  }
  for (let x = 0.5; x < W; x += 14) {
    c.moveTo(x, 0);
    c.lineTo(x, H);
  }
  c.stroke();
  c.strokeStyle = String(css('--accent', 0.24));
  c.beginPath();
  for (let y = 0.5; y < H; y += 70) {
    c.moveTo(0, y);
    c.lineTo(W, y);
  }
  for (let x = 0.5; x < W; x += 70) {
    c.moveTo(x, 0);
    c.lineTo(x, H);
  }
  c.stroke();
}
const nice = (v) => {
  const m = 10 ** Math.floor(Math.log10(v || 1));
  return [1, 2, 2.5, 5, 10].find((k) => k * m >= v) * m;
};
function trace(canvas, { v, from, to, zones, rings, names, bottom }) {
  const W = canvas.clientWidth;
  const H = canvas.clientHeight;
  if (!W) return null;
  const c = sharp(canvas, W, H);
  const P = 34;
  const B = bottom ?? 26;
  const a = Math.max(0, Math.floor(from));
  const b = Math.min(v.length - 1, Math.ceil(to));
  let hi = -Infinity;
  let lo = Infinity;
  for (let i = a; i <= b; i++) {
    hi = Math.max(hi, v[i]);
    lo = Math.min(lo, v[i]);
  }
  if (lo > 0 && lo < hi * 0.6) lo = 0;
  const room = (hi - lo || 1) * 0.06;
  hi += room;
  if (lo !== 0) lo -= room;
  const X = (i) => ((i - from) / (to - from || 1)) * W;
  const Y = (x) => P + (1 - (x - lo) / (hi - lo)) * (H - P - B);
  const ink = css('--w-ink');
  const dim = css('--w-dim');
  const red = css('--accent');
  const font = getComputedStyle(document.body).fontFamily;
  paper(c, W, H);
  c.font = `600 12.5px ${font}`;
  c.textBaseline = 'middle';
  let last = -1e9;
  for (const z of zones) {
    const x0 = X(z.from - 0.5);
    const x1 = X(z.to - 0.5);
    if (x1 < 0 || x0 > W) continue;
    const w = Math.max(3, x1 - x0);
    c.fillStyle = String(css('--accent', 0.2));
    c.fillRect(x0, 0, w, H - B);
    if (z.name) {
      const tw = c.measureText(z.name).width;
      const tx = clamp(x0 + w / 2 - tw / 2, 6, W - tw - 6);
      if (tx > last + 8) {
        c.fillStyle = String(ink);
        c.fillText(z.name, tx, 16);
        last = tx + tw;
      }
    }
  }
  c.strokeStyle = String(ink);
  c.lineWidth = b - a > 400 ? 1.1 : 1.8;
  c.lineJoin = 'round';
  c.beginPath();
  for (let i = a; i <= b; i++) i === a ? c.moveTo(X(i), Y(v[i])) : c.lineTo(X(i), Y(v[i]));
  c.stroke();
  const R = b - a > 700 ? 4.5 : b - a > 200 ? 5.5 : 7;
  for (let i = a; i <= b; i++)
    if (rings[i]) {
      const good = rings[i] === 2;
      c.beginPath();
      c.arc(X(i), Y(v[i]), R, 0, 7);
      c.lineWidth = good ? 2.6 : 1.5;
      c.strokeStyle = String(good ? red : dim);
      c.stroke();
    }
  c.fillStyle = String(dim);
  c.font = `500 12px ${font}`;
  c.textAlign = 'left';
  const step = nice((hi - lo) / 3.2);
  for (let y = Math.ceil(lo / step) * step; y < hi; y += step) {
    const t = Math.abs(step) < 1 ? y.toFixed(2) : n0(y);
    const tw = c.measureText(t).width;
    c.fillStyle = String(css('--w-panel', 0.86));
    c.fillRect(4, Y(y) - 9, tw + 8, 18);
    c.fillStyle = String(dim);
    c.fillText(t, 8, Y(y));
  }
  if (names) {
    const k = Math.max(2, Math.floor(W / 190));
    for (let j = 0; j <= k; j++) {
      const i = Math.round(from + ((to - from) * j) / k);
      c.textAlign = j === 0 ? 'left' : j === k ? 'right' : 'center';
      c.fillText(names(i), j === 0 ? 8 : j === k ? W - 8 : X(i), H - B / 2);
    }
    c.textAlign = 'left';
  }
  return { X, Y, W, H, a, b, B, c };
}
let geo = null;
function paint() {
  if (!state.metric) return;
  const v = values();
  const L = labels();
  const s = state.seen[state.pick];
  const F = state.metric.faults.slice(state.start);
  const g = graded();
  const zones = segments(L).map(([a, b]) => ({ from: a, to: b, name: KIND[F[a]] || F[a] || 'Fault' }));
  const day = (i) => {
    const t = state.metric.time[state.start + clamp(i, 0, v.length - 1)];
    return Number.isFinite(t)
      ? new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
      : n0(state.start + i + 1);
  };
  geo = trace(strip, {
    v,
    from: state.view[0],
    to: state.view[1],
    zones,
    rings: s.flags.map((f, i) => (f ? (g ? (L[i] ? 2 : 1) : 2) : 0)),
    names: day,
  });
  if (geo && hover !== null) {
    const { c, X, Y, H } = geo;
    c.strokeStyle = String(css('--w-ink', 0.5));
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(X(hover), 0);
    c.lineTo(X(hover), H - 26);
    c.stroke();
    c.beginPath();
    c.arc(X(hover), Y(v[hover]), 4, 0, 7);
    c.fillStyle = String(css('--w-ink'));
    c.fill();
  }
}
function look(i, x, y) {
  const v = values();
  const F = state.metric.faults.slice(state.start);
  const L = labels();
  hover = clamp(i, 0, v.length - 1);
  paint();
  const r = strip.getBoundingClientRect();
  tip.show(
    x ?? r.left + geo.X(hover),
    y ?? r.top + 60,
    label(hover),
    [
      { value: n0(v[hover]), label: state.metric.name },
      {
        value: state.runs[state.pick].scores[hover].toFixed(2),
        label: `score, alarm above ${state.seen[state.pick].level.toFixed(2)}`,
      },
      L[hover] && { value: KIND[F[hover]] || F[hover] || 'Fault', label: '' },
    ].filter(Boolean),
  );
}
strip.addEventListener('pointermove', (e) => {
  if (!geo) return;
  const r = strip.getBoundingClientRect();
  look(
    Math.round(state.view[0] + ((e.clientX - r.left) / r.width) * (state.view[1] - state.view[0])),
    e.clientX,
    e.clientY,
  );
});
const forget = () => {
  hover = null;
  tip.hide();
  paint();
};
strip.addEventListener('pointerleave', forget);
strip.addEventListener('blur', forget);
strip.addEventListener('keydown', (e) => {
  const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (d) {
    e.preventDefault();
    look((hover ?? Math.round(state.view[0])) + d);
  }
});
function goTo(a, b) {
  state.want = [a, b];
  const from = [...state.view];
  sliding?.();
  sliding = tween((t) => {
    state.view = [from[0] + (a - from[0]) * t, from[1] + (b - from[1]) * t];
    paint();
  }, 700);
}

function drawViews() {
  const v = values();
  const F = state.metric.faults.slice(state.start);
  const zones = segments(labels());
  const all = [0, v.length - 1];
  const chosen = (a, b) => String(state.want[0] === a && state.want[1] === b);
  const s = state.seen[state.pick];
  const near = ([a, b]) => {
    const pad = Math.max(30, Math.round((b - a) * 0.9));
    return [Math.max(0, a - pad), Math.min(v.length - 1, b + pad)];
  };
  $('#views').replaceChildren(
    h(
      'button',
      {
        type: 'button',
        'aria-pressed': chosen(...all),
        onclick: () => {
          goTo(...all);
          drawViews();
        },
      },
      h('b', {}, 'All of it'),
      h('span', {}, plural(v.length, state.own ? 'reading' : 'hour')),
    ),
    ...zones.slice(0, 7).map((z) => {
      const w = near(z);
      const got = s.flags.slice(...z).reduce((a, b) => a + b, 0);
      return h(
        'button',
        {
          type: 'button',
          'aria-pressed': chosen(...w),
          onclick: () => {
            goTo(...w);
            drawViews();
          },
        },
        h('b', {}, KIND[F[z[0]]] || F[z[0]] || 'Fault'),
        h('span', {}, got ? `${got} of ${z[1] - z[0]} hours caught` : 'missed'),
      );
    }),
  );
}

// ── seven lanes, one per detector, on the chart's own time line ──
function drawLanes() {
  const L = labels();
  const g = graded();
  const zones = segments(L);
  const box = $('#lanes');
  const again = box.children.length === IDS.length;
  if (!again)
    box.replaceChildren(
      ...IDS.map((id) =>
        h(
          'button',
          { type: 'button', role: 'radio', class: 'lane', 'data-id': id, onclick: () => choose(id) },
          h('span', { class: 'who' }, h('b', {}, DETECTORS[id].name), h('small', {}, DETECTORS[id].idea)),
          h('canvas', { 'aria-hidden': 'true' }),
          h('span', { class: 'tally' }),
        ),
      ),
    );
  for (const row of box.children) {
    const id = row.dataset.id;
    const s = state.seen[id];
    const caught = zones.filter(([a, b]) => s.flags.slice(a, b).some(Boolean)).length;
    row.setAttribute('aria-checked', String(id === state.pick));
    row.tabIndex = id === state.pick ? 0 : -1;
    row.lastChild.replaceChildren(
      ...(g
        ? [
            h('b', {}, n0(s.strict.fp)),
            h('small', {}, s.strict.fp === 1 ? 'false alarm' : 'false alarms'),
            h('b', {}, `${caught} of ${zones.length}`),
            h('small', {}, 'faults found'),
          ]
        : [
            h('b', {}, n0(s.alerts)),
            h('small', {}, s.alerts === 1 ? 'alarm' : 'alarms'),
            h('b', {}, `${((100 * s.alerts) / L.length).toFixed(1)}%`),
            h('small', {}, 'of readings'),
          ]),
    );
    const cv = row.querySelector('canvas');
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    if (!W) continue;
    const c = sharp(cv, W, H);
    const x = (i) => (i / L.length) * W;
    c.fillStyle = String(css('--accent', 0.2));
    zones.forEach(([a, b]) => c.fillRect(x(a), 0, Math.max(2, x(b) - x(a)), H));
    c.fillStyle = String(css('--w-dim'));
    s.flags.forEach((f, i) => {
      if (f && g && !L[i]) c.fillRect(x(i), H * 0.28, 1.4, H * 0.44);
    });
    c.fillStyle = String(css('--accent'));
    s.flags.forEach((f, i) => {
      if (f && (!g || L[i])) c.fillRect(x(i) - 0.5, 2, 2, H - 4);
    });
  }
}
function choose(id) {
  state.pick = id;
  drawLanes();
  if (!still())
    animate(
      $(`#lanes [data-id="${id}"] canvas`),
      { transform: ['scaleY(.35)', 'scaleY(1)'] },
      { type: spring, bounce: 0.35, duration: 0.45 },
    );
  drawViews();
  speak();
  drawAlarms();
  paint();
}
$('#lanes').addEventListener('keydown', (e) => {
  const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
  if (!d) return;
  e.preventDefault();
  const i = (IDS.indexOf(state.pick) + d + IDS.length) % IDS.length;
  choose(IDS[i]);
  $('#lanes').children[i].focus();
});
function speak() {
  const s = state.seen[state.pick];
  const name = DETECTORS[state.pick].name;
  const zones = segments(labels());
  const caught = zones.filter(([a, b]) => s.flags.slice(a, b).some(Boolean)).length;
  const g = graded();
  const what = state.metric.name;
  $('#huntLead').textContent = state.own
    ? `Your file has ${plural(state.metric.values.length, 'reading')} of ${what}. Every detector learned from the first half.${g ? ' They’re judged on the second half, using the labels in your file.' : ' There are no labels, so nobody can say which alarms are right. Look for the places where several agree.'}`
    : 'Every detector learned from the first eight weeks. These are the next eight, with four faults in them. Pick a detector to see where it raised the alarm.';
  if (!g)
    say('#huntSays', `${name} raised `, hit(plural(s.alerts, 'alarm')), ` in ${plural(s.flags.length, 'reading')}.`);
  else if (state.pick === 'random')
    say(
      '#huntSays',
      `Random numbers raised ${plural(s.alerts, 'alarm')}, and `,
      hit(
        s.strict.tp ? `${s.strict.tp === 1 ? 'one' : s.strict.tp} landed on a fault by luck` : 'none landed on a fault',
      ),
      '.',
    );
  else
    say(
      '#huntSays',
      `${name} raised ${plural(s.alerts, 'alarm')}. `,
      hit(`${n0(s.strict.tp)} ${s.strict.tp === 1 ? 'was' : 'were'} real`),
      `, and it found ${caught === zones.length ? `all ${zones.length}` : `${caught} of the ${zones.length}`} faults.`,
    );
  say(
    '#stripKeys',
    ...(g
      ? [
          h('span', {}, h('i', { class: 'ring good' }), 'Alarm during a fault'),
          h('span', {}, h('i', { class: 'ring' }), 'False alarm'),
          h('span', {}, h('i', { class: 'swatch', style: { '--c': 'var(--accent)' } }), 'Fault'),
        ]
      : [h('span', {}, h('i', { class: 'ring good' }), 'Alarm')]),
  );
  if (!state.own)
    $('#fileSays').textContent =
      'Have a metric of your own? A CSV with a column of readings is enough. It’s read here in your browser and never uploaded.';
}
$('#q').addEventListener('input', (e) => {
  state.q = 1 - e.target.value / 100;
  decide();
  drawViews();
});
function drawSeason() {
  const unit = state.own ? (p) => plural(p, 'reading') : (p) => (p === 24 ? 'the usual day' : 'the usual week');
  const P = state.period;
  const fits = state.metric.values.length / 2 >= P * 14;
  const set = (w) => {
    state.week = w;
    fit('seasonal');
    decide();
    drawViews();
    fold();
    word();
  };
  seg('#season', [[false, unit(P)], ...(fits ? [[true, unit(P * 7)]] : [])], () => state.week, set);
  const word = () => {
    const s = state.seen.seasonal;
    $('#seasonSays').textContent = state.own
      ? `The pattern in your file seems to repeat every ${plural(P, 'reading')}.`
      : state.week
        ? `It knows weekends are quieter now. It catches ${Math.round(s.strict.recall * 100)}% of the faulty hours, with ${s.strict.fp} false alarms.`
        : `It judges Saturday by the same day as Monday. It catches ${Math.round(s.strict.recall * 100)}% of the faulty hours, with ${s.strict.fp} false alarms.`;
  };
  word();
  drawSeason.word = word;
}
$('#q').addEventListener('change', () => drawSeason.word?.());
const ranked = () => {
  const s = state.seen[state.pick];
  const r = state.runs[state.pick];
  return s.flags
    .map((f, i) => (f ? i : -1))
    .filter((i) => i >= 0)
    .sort((a, b) => r.scores[b] - r.scores[a]);
};
function drawAlarms() {
  const v = values();
  const F = state.metric.faults.slice(state.start);
  const L = labels();
  const r = state.runs[state.pick];
  const g = graded();
  const list = ranked();
  $('#alarms').replaceChildren(
    h(
      'table',
      {},
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          ['When', state.metric.name, 'Score', g && 'Real?'].filter(Boolean).map((t) => h('th', {}, t)),
        ),
      ),
      h(
        'tbody',
        {},
        list
          .slice(0, 25)
          .map((i) =>
            h(
              'tr',
              {},
              h('td', {}, label(i)),
              h('td', {}, n0(v[i])),
              h('td', {}, r.scores[i].toFixed(2)),
              g && h('td', {}, L[i] ? KIND[F[i]] || 'Yes' : 'No'),
            ),
          ),
      ),
    ),
  );
}
$('#saveAlarms').addEventListener('click', () => {
  const v = values();
  const r = state.runs[state.pick];
  download(
    'alarms.csv',
    `when,value,score\n${ranked()
      .sort((a, b) => a - b)
      .map((i) => {
        const t = state.metric.time[state.start + i];
        return `${Number.isFinite(t) ? new Date(t).toISOString().slice(0, 19) : state.start + i + 1},${v[i]},${r.scores[i].toFixed(4)}`;
      })
      .join('\n')}\n`,
  );
});

// ── the visitor's own file ──
let ownText = '';
let sample = null;
const problem = (t) => {
  $('#problem').hidden = !t;
  $('#problem').textContent = t || '';
};
function load(text, name, col) {
  try {
    const m = readMetric(text, col);
    ownText = text;
    problem('');
    if (m.values.length > 20000) {
      for (const k of ['time', 'values', 'labels', 'faults']) m[k] = m[k].slice(-20000);
      m.cut = true;
    }
    learn(m, true);
    $('#sample').hidden = false;
    $('#fileSays').textContent =
      `Showing ${name}.${m.skipped ? ` I skipped ${plural(m.skipped, 'row')} with no number.` : ''}${m.cut ? ' It’s long, so these are the last 20,000 readings.' : ''}`;
    $('#colPick').hidden = m.columns.length < 2;
    $('#col').replaceChildren(...m.columns.map((c) => h('option', { value: c.c, selected: c.c === m.column }, c.name)));
    $('#col').onchange = (e) => load(ownText, name, Number(e.target.value));
    if (col === undefined) $('#hunt').scrollIntoView({ behavior: still() ? 'instant' : 'smooth' });
  } catch (e) {
    problem(e.message);
  }
}
dropFile($('#drop'), $('#pick'), (text, name) => load(text, name));
$('#sample').addEventListener('click', () => {
  problem('');
  $('#sample').hidden = true;
  $('#colPick').hidden = true;
  learn(sample, false);
});

// ── the same readings, folded so each row is a day ──
const land = { mode: 'raw', version: 0 };
function fold() {
  const P = state.period;
  const all = state.metric.values;
  const rows = Math.min(170, Math.floor(all.length / P));
  const first = all.length - rows * P - (all.length % P);
  const bin = Math.ceil(P / 96);
  const cols = Math.floor(P / bin);
  const S = seasonLength();
  const half = all.slice(0, Math.floor(all.length / 2));
  const profile = DETECTORS.seasonal.make({ period: S }).fit(half).profile;
  const left = all.map((v, i) => v - profile[i % S]);
  const mid = 0;
  const grid = (src) => {
    const out = [];
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++) {
        let s = 0;
        for (let k = 0; k < bin; k++) s += src[first + r * P + c * bin + k];
        out.push(s / bin);
      }
    return out;
  };
  const raw = grid(all);
  const rest = grid(left);
  const top = cutoff(raw.map(Math.abs), 0.999) || 1;
  const zones = segments(state.metric.labels)
    .filter(([a]) => a >= first)
    .map(([a, b]) => {
      let top = a;
      for (let k = a; k < b; k++) if (Math.abs(left[k]) > Math.abs(left[top])) top = k;
      const i = top - first;
      return {
        r: Math.floor(i / P),
        c: Math.min(cols - 1, Math.floor((i % P) / bin)),
        name: KIND[state.metric.faults[a]] || 'Fault',
      };
    });
  const spread =
    cutoff(
      rest.map((x) => Math.abs(x - mid)),
      0.5,
    ) || 1;
  Object.assign(land, { P, bin, rows, cols, first, raw, rest, top, zones, spread, version: land.version + 1 });
  $('#foldLead').textContent = state.own
    ? `Here are your readings again, cut every ${P} and laid side by side. If they share a shape, take it away and look at what’s left.`
    : 'Here are all sixteen weeks again, cut into days and laid side by side. The hill in the middle is every afternoon being busy. Take the usual shape away and the faults have nowhere to hide.';
  foldWords();
  view3d?.wake?.();
}
function foldWords() {
  say(
    '#foldSays',
    ...(land.mode === 'raw'
      ? [
          state.own
            ? 'Any repeating pattern makes ridges here.'
            : 'A quiet night and an outage look much the same from here. ',
          !state.own && hit('That’s what fools the simple detectors.'),
        ]
      : state.own
        ? ['What still stands out ', hit('broke the pattern'), '.']
        : [
            'What’s left is weekends, a slow climb and ',
            hit('six faults'),
            state.week ? '. With the usual week removed, the weekends go too.' : '.',
          ]),
  );
}
seg(
  '#foldMode',
  [
    ['raw', 'As it came in'],
    ['rest', 'Minus the usual shape'],
  ],
  () => land.mode,
  (m) => {
    land.mode = m;
    land.moved = true;
    foldWords();
    view3d?.wake();
  },
);
let view3d;
const makeLand = () =>
  stage(
    $('#land'),
    ({ THREE, root, colour, label: tag }) => {
      let mesh;
      let lines;
      let seen = -1;
      let now = [];
      let tags = [];
      const ink = colour('--w-ink');
      const panel = colour('--w-panel');
      const red = colour('--accent');
      const tone = new THREE.Color();
      const low = panel.clone().lerp(ink, 0.16);
      const high = panel.clone().lerp(ink, 0.8);
      const D = 10.4;
      const W = 6.6;
      const axis = [tag('', 'soft'), tag('', 'soft')];
      const X = (c) => (c / (land.cols - 1) - 0.5) * W;
      const Z = (r) => (0.5 - r / (land.rows - 1)) * D;
      const height = (v) => (v / land.top) * 2.1;
      const lay = () => {
        seen = land.version;
        [mesh, lines].forEach((m) => {
          if (m) {
            root.remove(m);
            m.geometry.dispose();
            m.material.dispose();
          }
        });
        tags.forEach((t) => t.el.remove());
        const n = land.rows * land.cols;
        const pos = new Float32Array(n * 3);
        const col = new Float32Array(n * 3);
        const idx = [];
        const li = [];
        for (let r = 0; r < land.rows; r++)
          for (let c = 0; c < land.cols; c++) {
            const i = r * land.cols + c;
            pos[i * 3] = X(c);
            pos[i * 3 + 2] = Z(r);
            if (c < land.cols - 1) {
              li.push(i, i + 1);
              if (r < land.rows - 1) idx.push(i, i + 1, i + land.cols, i + 1, i + land.cols + 1, i + land.cols);
            }
          }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
        g.setIndex(idx);
        mesh = new THREE.Mesh(
          g,
          new THREE.MeshLambertMaterial({
            vertexColors: true,
            side: THREE.DoubleSide,
            polygonOffset: true,
            polygonOffsetFactor: 1,
            polygonOffsetUnits: 1,
          }),
        );
        root.add(mesh);
        const lg = new THREE.BufferGeometry();
        lg.setAttribute('position', g.getAttribute('position'));
        lg.setIndex(li);
        lines = new THREE.LineSegments(
          lg,
          new THREE.LineBasicMaterial({ color: ink, transparent: true, opacity: 0.3 }),
        );
        root.add(lines);
        now = new Float32Array(n).fill(0);
        tags = land.zones.map((z) => tag(z.name, 'pin'));
        axis[0].text(state.own ? 'start of the cycle' : 'midnight');
        axis[1].text(state.own ? 'end of the cycle' : 'midnight again');
        axis[0].set(X(0), -0.25, D / 2 + 0.35);
        axis[1].set(X(land.cols - 1), -0.25, D / 2 + 0.35);
      };
      root.position.y = -0.55;
      return {
        frame(t, dt) {
          if (!land.rows) return false;
          if (seen !== land.version) lay();
          const src = land.mode === 'raw' ? land.raw : land.rest;
          const g = mesh.geometry;
          const pos = g.getAttribute('position');
          const col = g.getAttribute('color');
          const k = still() ? 1 : 1 - Math.exp(-dt * 5);
          let far = 0;
          for (let i = 0; i < src.length; i++) {
            const goalY = height(src[i]);
            const d = goalY - now[i];
            far = Math.max(far, Math.abs(d));
            now[i] += d * k;
            pos.array[i * 3 + 1] = now[i];
            const odd = clamp((Math.abs(land.rest[i]) / land.spread - 3.6) / 2.4, 0, 1) * (land.mode === 'raw' ? 0 : 1);
            tone
              .copy(low)
              .lerp(high, clamp(land.mode === 'raw' ? now[i] / 1.7 : 0.25 + now[i] * 0.3, 0, 1))
              .lerp(red, odd);
            col.array[i * 3] = tone.r;
            col.array[i * 3 + 1] = tone.g;
            col.array[i * 3 + 2] = tone.b;
          }
          pos.needsUpdate = col.needsUpdate = true;
          g.computeVertexNormals();
          g.computeBoundingSphere();
          land.zones.forEach((z, j) =>
            tags[j].set(X(z.c), now[z.r * land.cols + z.c] + 0.28 + root.position.y * 0, Z(z.r)),
          );
          return far > 0.002;
        },
        pick(ray, e) {
          if (!ray || !mesh) return tip.hide();
          const at = ray.intersectObject(mesh)[0];
          if (!at) return tip.hide();
          const c = clamp(Math.round((at.point.x / W + 0.5) * (land.cols - 1)), 0, land.cols - 1);
          const r = clamp(Math.round((0.5 - at.point.z / D) * (land.rows - 1)), 0, land.rows - 1);
          const i = r * land.cols + c;
          const was = state.start;
          state.start = 0;
          const t = label(land.first + r * land.P + c * land.bin);
          state.start = was;
          tip.show(e.clientX, e.clientY, t, [
            { value: n0(land.raw[i]), label: state.metric.name },
            { value: `${land.rest[i] >= 0 ? '+' : '−'}${n0(Math.abs(land.rest[i]))}`, label: 'against the usual' },
          ]);
        },
      };
    },
    {
      distance: phone ? 13.6 : 14.6,
      pitch: 0.62,
      yaw: -0.62,
      minPitch: 0.12,
      maxPitch: 1.35,
      sway: 0.06,
      fov: 34,
      lift: phone ? 0 : 0.05,
    },
  );

// ── a server to break ──
const feed = {
  v: [],
  rings: [],
  zones: [],
  fault: null,
  left: 0,
  asked: [],
  first: {},
  noticed: Object.fromEntries(Object.keys(FAULTS).map((f) => [f, null])),
  falseAlarms: {},
  calm: 0,
  i: 0,
  running: false,
  timer: 0,
};
const crew = {};
function trainCrew() {
  const rng = new PyRandom(11);
  const calm = Array.from({ length: 24 * 56 }, (_, i) => reading(i, null, 0, () => rng.random()));
  for (const id of IDS) {
    const d = DETECTORS[id].make({ seasonal: { period: 168 }, forest: { window: 12 } }[id]).fit(calm);
    crew[id] = { d, level: cutoff(d.score(calm), id === 'random' ? 0.99 : 0.997), rng: new PyRandom(77) };
    feed.falseAlarms[id] = 0;
  }
  feed.v = calm.slice(-24 * 28);
  feed.rings = feed.v.map(() => 0);
  feed.i = feed.v.length;
  feed.base = 0;
}
function step() {
  const f = feed.fault ? FAULTS[feed.fault] : null;
  const k = f ? f.hours - feed.left : 0;
  feed.v.push(reading(feed.i++, f, k));
  const n = feed.v.length;
  const phase = Math.max(0, Math.floor((n - 504) / 168) * 168);
  const long = feed.v.slice(phase);
  const short = feed.v.slice(-13);
  let ring = 0;
  for (const id of IDS) {
    const c = crew[id];
    const score =
      id === 'random'
        ? c.rng.random()
        : id === 'forest'
          ? c.d.score(short).at(-1)
          : id === 'seasonal' || id === 'ewma'
            ? c.d.score(long).at(-1)
            : c.d.score(short.slice(-1))[0];
    c.on = score > c.level;
    if (c.on) {
      if (f) {
        if (feed.first[id] === undefined) feed.first[id] = k;
      } else if (feed.quiet > 30) feed.falseAlarms[id]++;
      if (id === 'seasonal') ring = f ? 2 : 1;
    }
  }
  feed.rings.push(ring);
  if (f) {
    feed.zones.at(-1).to = n;
    if (--feed.left <= 0) finish();
  } else {
    feed.quiet = (feed.quiet ?? 99) + 1;
    if (feed.quiet > 30) feed.calm++;
  }
  if (n > 24 * 63) {
    feed.v.splice(0, 168);
    feed.rings.splice(0, 168);
    feed.zones = feed.zones.map((z) => ({ ...z, from: z.from - 168, to: z.to - 168 })).filter((z) => z.to > 0);
  }
}
function finish() {
  feed.noticed[feed.fault] = { ...feed.first };
  const f = FAULTS[feed.fault];
  const fast = IDS.filter((id) => id !== 'random' && feed.first[id] !== undefined).sort(
    (a, b) => feed.first[a] - feed.first[b],
  );
  const missed = IDS.filter((id) => id !== 'random' && feed.first[id] === undefined);
  const names = (l) =>
    l
      .map((id) => DETECTORS[id].name)
      .join(', ')
      .replace(/, ([^,]*)$/, ' and $1');
  say(
    '#liveSays',
    `${f.name}: `,
    fast.length
      ? hit(
          `${names(fast.filter((id) => feed.first[id] === feed.first[fast[0]]))} noticed ${feed.first[fast[0]] === 0 ? 'in the first hour' : `after ${plural(feed.first[fast[0]], 'hour')}`}`,
        )
      : hit('nobody noticed'),
    missed.length && fast.length ? `. ${names(missed)} never did.` : '.',
  );
  const col = Object.keys(FAULTS).indexOf(feed.fault) + 2;
  feed.fault = null;
  feed.quiet = 0;
  drawBreakers();
  drawBoard();
  if (!still())
    animate(
      [...document.querySelectorAll(`#board td:nth-child(${col})`)],
      { opacity: [0, 1], transform: ['translateY(8px)', 'none'] },
      { duration: 0.3, delay: stagger(0.05) },
    );
}
function breakIt(id) {
  if (feed.fault) return;
  feed.fault = id;
  feed.left = FAULTS[id].hours;
  feed.first = {};
  feed.zones.push({ from: feed.v.length, to: feed.v.length, name: FAULTS[id].name });
  drawBreakers();
  say('#liveSays', `${FAULTS[id].name} started. Who’ll notice?`);
  if (still()) {
    while (feed.fault) step();
    for (let i = 0; i < 12; i++) step();
    paintFeed();
    drawBoard();
  }
}
const drawBreakers = () =>
  $('#breakers').replaceChildren(
    ...Object.entries(FAULTS).map(([id, f]) =>
      h(
        'button',
        { type: 'button', disabled: !!feed.fault, class: feed.fault === id ? 'on' : '', onclick: () => breakIt(id) },
        h('b', {}, f.name),
        h('span', {}, `${f.hours} hours`),
      ),
    ),
  );
function drawBoard() {
  const F = Object.entries(FAULTS);
  $('#board').replaceChildren(
    h(
      'thead',
      {},
      h(
        'tr',
        {},
        h('th', {}, 'Detector'),
        F.map(([, f]) => h('th', {}, f.name)),
        h('th', {}, 'False alarms'),
      ),
    ),
    h(
      'tbody',
      {},
      IDS.map((id) =>
        h(
          'tr',
          { class: crew[id]?.on ? 'on' : '', 'data-id': id },
          h('th', { scope: 'row' }, h('i', { class: 'lamp' }), DETECTORS[id].name),
          F.map(([f]) => {
            const r = feed.noticed[f];
            return h(
              'td',
              { class: !r ? 'wait' : r[id] === undefined ? 'miss' : '' },
              !r ? 'Not tried' : r[id] === undefined ? 'Missed' : r[id] === 0 ? 'At once' : `${r[id]} h`,
            );
          }),
          h('td', { class: 'fa' }, n0(feed.falseAlarms[id] ?? 0)),
        ),
      ),
    ),
  );
}
const feedNow = $('#feed');
function paintFeed() {
  const n = feed.v.length;
  const span = phone ? 96 : 168;
  trace(feedNow, {
    v: feed.v,
    from: n - span,
    to: n + 2,
    zones: feed.zones.filter((z) => z.to > n - span),
    rings: feed.rings,
    bottom: 10,
  });
  for (const row of $('#board').tBodies[0]?.rows || []) {
    const id = row.dataset.id;
    row.classList.toggle('on', !!crew[id].on);
    const fa = row.lastChild;
    const t = n0(feed.falseAlarms[id]);
    if (fa.textContent !== t) fa.textContent = t;
  }
}
let onAir = false;
let before = 0;
function air(t) {
  if (!onAir || still() || document.hidden) {
    feed.running = false;
    return;
  }
  if (t - before > 95) {
    before = t;
    step();
    paintFeed();
  }
  requestAnimationFrame(air);
}
const wakeFeed = () => {
  if (onAir && !feed.running && !still()) {
    feed.running = true;
    requestAnimationFrame(air);
  }
};
new IntersectionObserver(([e]) => {
  onAir = e.isIntersecting;
  wakeFeed();
}).observe(feedNow);
addEventListener('fx:motion', wakeFeed);
document.addEventListener('visibilitychange', wakeFeed);

// ── two ways to count ──
const truth = [...'000011111111000000111100'].map(Number);
const mine = truth.map(() => 0);
mine[7] = 1;
mine[15] = 1;
function drawToy() {
  $('#toy').replaceChildren(
    ...truth.map((t, i) =>
      h(
        'button',
        {
          type: 'button',
          class: `${t ? 'bad' : ''}`,
          'aria-pressed': String(!!mine[i]),
          'aria-label': `Hour ${i + 1}, ${t ? 'faulty' : 'normal'}${mine[i] ? ', alarm raised' : ''}`,
          onclick: () => {
            mine[i] = 1 - mine[i];
            drawToy();
            $('#toy').children[i].focus();
          },
        },
        h('i', {}),
      ),
    ),
  );
  const strict = counts(truth, mine);
  const kind = counts(truth, adjust(truth, mine));
  const was = drawToy.was || [0, 0];
  if (!$('#grades').children.length)
    $('#grades').replaceChildren(
      ...[
        ['Hour by hour', 'plain'],
        ['One hit counts for all', 'kind'],
      ].map(([t, c]) => h('div', { class: `grade ${c}` }, h('b', {}), h('span', {}, t), h('i', {}, h('em', {})))),
      h('p', { class: 'fine' }),
    );
  [strict.f1, kind.f1].forEach((v, i) => {
    const el = $('#grades').children[i];
    const put = (x) => {
      el.firstChild.textContent = n2(x);
      el.querySelector('em').style.width = `${x * 100}%`;
    };
    tween((t) => put(was[i] + (v - was[i]) * t), 350);
  });
  drawToy.was = [strict.f1, kind.f1];
  $('#grades').lastChild.textContent = `Both are F1 scores for the same ${plural(
    mine.reduce((a, b) => a + b, 0),
    'alarm',
  )}. ${strict.tp ? `${plural(strict.tp, 'hour')} really caught, credited as ${kind.tp}.` : 'None of them hit a fault yet.'}`;
}
let curveOf = 'random';
let curve;
function drawCurve() {
  const L = sample.labels.slice(1344);
  const r = (curveRuns[curveOf] ??= run(curveOf, sample.values.slice(0, 1344), sample.values.slice(1344)));
  const x = Array.from({ length: 50 }, (_, i) => (i + 1) / 2);
  const j = x.map((p) => judge(r, L, 1 - p / 100));
  const plain = j.map((k) => k.strict.f1);
  const kind = j.map((k) => k.adjusted.f1);
  const top = kind.indexOf(Math.max(...kind));
  const name = DETECTORS[curveOf].name;
  const forest = judge(
    (curveRuns.forest ??= run('forest', sample.values.slice(0, 1344), sample.values.slice(1344))),
    L,
    0.98,
  ).strict.f1;
  const o = {
    series: [
      { name: 'One hit counts for all', color: 'var(--c2)', y: kind, x },
      { name: 'Hour by hour', color: 'var(--c1)', y: plain, x },
    ],
    x: { fmt: (v) => `${+v.toFixed(1)}%`, label: 'Share of hours that would sound the alarm', whole: false },
    y: { domain: [0, 1], fmt: n2 },
    height: 270,
    table: true,
    label: `${name}: the F1 score under both ways of counting`,
  };
  curve ? curve.update(o) : (curve = lineChart($('#curve'), o));
  $('#curveTitle').textContent = 'The same trick on the real data';
  say(
    '#curveSays',
    curveOf === 'random' ? 'Random numbers reach ' : `${name} goes from ${n2(Math.max(...plain))} at best to `,
    hit(n2(kind[top])),
    curveOf === 'random'
      ? ` when one hit counts for the whole fault, and never pass ${n2(Math.max(...plain))} when it doesn’t. That beats the isolation forest’s honest score of ${n2(forest)}.`
      : ' when one hit counts for the whole fault. Always ask which way a score was counted.',
  );
}
const curveRuns = {};

// ── masking ──
let maskChart;
const sizes = Array.from({ length: 99 }, (_, i) => 100 + i * 50);
const masked = sizes.map((size) => {
  const v = Array.from({ length: 300 }, (_, i) => 100 + (i % 7));
  v[100] = 250;
  v[200] = size;
  return ['zscore', 'robust'].map((id) => DETECTORS[id].make().fit(v).score(v)[100]);
});
function drawMask() {
  const size = Number($('#big').value);
  const i = sizes.indexOf(size);
  const [z, r] = masked[i];
  $('#bigV').textContent = n0(size);
  say(
    '#maskSays',
    z > 3 ? `Both see it. The z-score gives the 250 a ${z.toFixed(1)}, ` : 'The z-score gives the 250 only ',
    z > 3 ? 'well over the usual alarm level of 3.' : hit(z.toFixed(1)),
    z > 3 ? null : `, under the usual alarm level of 3. The robust one still says ${r.toFixed(0)}.`,
  );
  const o = {
    series: [
      { name: 'Robust z-score', color: 'var(--c1)', y: masked.map((m) => m[1]), x: sizes },
      { name: 'Z-score', color: 'var(--c2)', y: masked.map((m) => m[0]), x: sizes },
      { name: 'Alarm level', color: 'var(--w-dim)', y: sizes.map(() => 3), x: sizes, dash: '5 4', width: 1.5 },
    ],
    marks: [{ x: size }],
    dots: [
      { x: size, y: r, color: 'var(--c1)' },
      { x: size, y: z, color: 'var(--c2)' },
    ],
    x: { fmt: n0, label: 'Size of the second bad reading' },
    y: { log: true, domain: [0.3, 100], fmt: (v) => String(+v.toPrecision(2)) },
    height: 260,
    table: true,
    label: 'Score of the 250 as the second bad reading grows',
  };
  maskChart ? maskChart.update(o) : (maskChart = lineChart($('#maskChart'), o));
}
$('#big').addEventListener('input', drawMask);

// ── go ──
sample = readMetric(await fetchData('data/server-requests.csv', 'text'));
learn(sample, false);
view3d = makeLand();
onResize(strip, paint);
onResize($('#lanes'), drawLanes);
onTheme(() => {
  paint();
  drawLanes();
  if (feed.v.length) paintFeed();
});
drawToy();
seg(
  '#curvePick',
  ['random', 'seasonal', 'forest', 'zscore'].map((id) => [id, DETECTORS[id].name]),
  () => curveOf,
  (id) => {
    curveOf = id;
    drawCurve();
  },
);
onSeen($('#curve'), drawCurve);
onSeen($('#maskChart'), drawMask);
$('#bigV').textContent = '250';
onSeen(
  $('#feed'),
  () => {
    trainCrew();
    drawBoard();
    drawBreakers();
    paintFeed();
    say('#liveSays', 'All quiet. Pick something to break.');
    wakeFeed();
    onResize(feedNow, paintFeed);
  },
  '600px',
);
