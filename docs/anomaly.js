// The detectors and the scoring of the anomaly Python package, for the browser. tests/web checks every number against Python.

// ── Python's random module (MT19937), so a seeded forest grows the same trees here ──
export class PyRandom {
  constructor(seed) {
    const mt = (this.mt = new Uint32Array(624));
    const key = [];
    let v = BigInt(Math.abs(Math.trunc(seed)));
    do {
      key.push(Number(v & 0xffffffffn));
      v >>= 32n;
    } while (v);
    mt[0] = 19650218;
    for (let i = 1; i < 624; i++) mt[i] = Math.imul(1812433253, mt[i - 1] ^ (mt[i - 1] >>> 30)) + i;
    let i = 1;
    let j = 0;
    for (let k = Math.max(624, key.length); k; k--) {
      mt[i] = (mt[i] ^ Math.imul(mt[i - 1] ^ (mt[i - 1] >>> 30), 1664525)) + key[j] + j;
      if (++i > 623) {
        mt[0] = mt[623];
        i = 1;
      }
      if (++j >= key.length) j = 0;
    }
    for (let k = 623; k; k--) {
      mt[i] = (mt[i] ^ Math.imul(mt[i - 1] ^ (mt[i - 1] >>> 30), 1566083941)) - i;
      if (++i > 623) {
        mt[0] = mt[623];
        i = 1;
      }
    }
    mt[0] = 0x80000000;
    this.at = 624;
  }
  word() {
    const { mt } = this;
    if (this.at > 623) {
      for (let k = 0; k < 624; k++) {
        const y = (mt[k] & 0x80000000) | (mt[(k + 1) % 624] & 0x7fffffff);
        mt[k] = mt[(k + 397) % 624] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
      }
      this.at = 0;
    }
    let y = mt[this.at++];
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    return (y ^ (y >>> 18)) >>> 0;
  }
  random() {
    const a = this.word() >>> 5;
    const b = this.word() >>> 6;
    return (a * 67108864 + b) / 9007199254740992;
  }
  below(n) {
    const k = 32 - Math.clz32(n);
    let r;
    do r = this.word() >>> (32 - k);
    while (r >= n);
    return r;
  }
  uniform(a, b) {
    return a + (b - a) * this.random();
  }
  sample(list, k) {
    const n = list.length;
    const out = [];
    if (n <= 21 + (k > 5 ? 4 ** Math.ceil(Math.log(k * 3) / Math.log(4)) : 0)) {
      const pool = [...list];
      for (let i = 0; i < k; i++) {
        const j = this.below(n - i);
        out.push(pool[j]);
        pool[j] = pool[n - i - 1];
      }
      return out;
    }
    const used = new Set();
    while (out.length < k) {
      let j;
      do j = this.below(n);
      while (used.has(j));
      used.add(j);
      out.push(list[j]);
    }
    return out;
  }
}

const mean = (v) => v.reduce((s, x) => s + x, 0) / v.length;
const sorted = (v) => Float64Array.from(v).sort();
export const median = (v) => {
  const o = sorted(v);
  const m = o.length >> 1;
  return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2;
};
const tiny = (scale, size) => scale <= 1e-9 * Math.max(size, 1);
// the median absolute deviation, then the mean one when more than half the points are identical, then nothing
const scaleOf = (dev) => {
  const size = dev.length ? mean(dev) : 0;
  const mad = dev.length ? median(dev) : 0;
  return !tiny(mad, size) ? mad : !tiny(size, size) ? size : 0;
};
const flat = (series) => series.map(() => 0);

const expected = (n) => (n <= 1 ? 0 : 2 * (Math.log(n - 1) + 0.5772156649) - (2 * (n - 1)) / n);

// each factory returns { fit(series), score(series) }; a higher score is stranger
export const DETECTORS = {
  seasonal: {
    name: 'Seasonal residual',
    idea: 'Learns the usual day, then judges what’s left over.',
    make: ({ period = 24 } = {}) => {
      let profile;
      let mad;
      const left = (v) => v.map((x, i) => x - profile[i % period]);
      return {
        fit(v) {
          profile = Array.from({ length: period }, (_, p) => {
            const same = v.filter((_, i) => i % period === p);
            return same.length ? median(same) : median(v);
          });
          const r = left(v);
          const c = median(r);
          mad = scaleOf(r.map((x) => Math.abs(x - c)));
          this.profile = profile;
          return this;
        },
        score(v) {
          if (!mad) return flat(v);
          const r = left(v);
          const c = median(r);
          return r.map((x) => (Math.abs(x - c) * 0.6745) / mad);
        },
      };
    },
  },
  forest: {
    name: 'Isolation forest',
    idea: 'Cuts the data at random. Odd points end up alone after few cuts.',
    make: ({ trees = 100, size = 256, window = 12, seed = 5 } = {}) => {
      let forest = [];
      let height = 1;
      const rows = (v) =>
        v.map((x, i) => [x, x - median(v.slice(Math.max(0, i - window), i + 1)), x - (i ? v[i - 1] : x)]);
      const grow = (set, depth, limit, rng) => {
        if (depth >= limit || set.length <= 1) return set.length;
        for (let t = 0; t < 3; t++) {
          const c = rng.below(3);
          let lo = Infinity;
          let hi = -Infinity;
          for (const r of set) {
            if (r[c] < lo) lo = r[c];
            if (r[c] > hi) hi = r[c];
          }
          if (lo === hi) continue;
          const cut = rng.uniform(lo, hi);
          const a = set.filter((r) => r[c] < cut);
          const b = set.filter((r) => r[c] >= cut);
          if (a.length && b.length) return [c, cut, grow(a, depth + 1, limit, rng), grow(b, depth + 1, limit, rng)];
        }
        return set.length;
      };
      const path = (node, row) => {
        let d = 0;
        while (typeof node !== 'number') {
          node = row[node[0]] < node[1] ? node[2] : node[3];
          d++;
        }
        return d + expected(node);
      };
      return {
        fit(v) {
          const rng = new PyRandom(seed);
          const all = rows(v);
          const n = Math.min(size, all.length);
          const limit = n > 1 ? Math.max(1, Math.ceil(Math.log2(n))) : 1;
          forest = Array.from({ length: trees }, () => grow(rng.sample(all, n), 0, limit, rng));
          height = expected(n) || 1;
          return this;
        },
        score(v) {
          return rows(v).map((r) => {
            let s = 0;
            for (const t of forest) s += path(t, r);
            return 2 ** (-(s / forest.length) / height);
          });
        },
      };
    },
  },
  ewma: {
    name: 'Moving average',
    idea: 'Compares each hour with a running average that keeps adapting.',
    make: ({ alpha = 0.1 } = {}) => {
      let centre;
      let sigma;
      const left = (v) => {
        let level = v[0];
        return v.map((x) => {
          const r = x - level;
          level = alpha * x + (1 - alpha) * level;
          return r;
        });
      };
      return {
        fit(v) {
          const r = left(v);
          centre = median(r);
          sigma = scaleOf(r.map((x) => Math.abs(x - centre)));
          return this;
        },
        score(v) {
          return sigma ? left(v).map((x) => Math.abs(x - centre) / sigma) : flat(v);
        },
      };
    },
  },
  zscore: {
    name: 'Z-score',
    idea: 'Distance from the average, in standard deviations.',
    make: () => {
      let mu;
      let sd;
      return {
        fit(v) {
          mu = mean(v);
          sd = v.length < 2 ? 0 : Math.sqrt(v.reduce((s, x) => s + (x - mu) ** 2, 0) / (v.length - 1));
          return this;
        },
        score(v) {
          return sd ? v.map((x) => Math.abs(x - mu) / sd) : flat(v);
        },
      };
    },
  },
  robust: {
    name: 'Robust z-score',
    idea: 'The same, from the median, so outliers can’t drag it.',
    make: () => {
      let mid;
      let mad;
      return {
        fit(v) {
          mid = median(v);
          mad = scaleOf(v.map((x) => Math.abs(x - mid)));
          return this;
        },
        score(v) {
          return mad ? v.map((x) => (Math.abs(x - mid) * 0.6745) / mad) : flat(v);
        },
      };
    },
  },
  iqr: {
    name: 'Quartile range',
    idea: 'How far outside the middle half of the data.',
    make: () => {
      let q1;
      let q3;
      return {
        fit(v) {
          const o = sorted(v);
          q1 = o[Math.floor(o.length / 4)];
          q3 = o[Math.floor((3 * o.length) / 4)];
          return this;
        },
        score(v) {
          return q3 - q1 ? v.map((x) => Math.max(q1 - x, x - q3, 0) / (q3 - q1)) : flat(v);
        },
      };
    },
  },
  random: {
    name: 'Random numbers',
    idea: 'Never looks at the data at all. It’s here as the control.',
    make: ({ seed = 3 } = {}) => ({
      fit() {
        return this;
      },
      score(v) {
        const rng = new PyRandom(seed);
        return v.map(() => rng.random());
      },
    }),
  },
};

// ── scoring ──
export function counts(labels, flags) {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  for (let i = 0; i < labels.length; i++) {
    if (flags[i]) labels[i] ? tp++ : fp++;
    else if (labels[i]) fn++;
  }
  const precision = tp + fp ? tp / (tp + fp) : 0;
  const recall = tp + fn ? tp / (tp + fn) : 0;
  return {
    tp,
    fp,
    fn,
    precision,
    recall,
    f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0,
  };
}
export function segments(labels) {
  const out = [];
  let start = -1;
  for (let i = 0; i <= labels.length; i++) {
    if (labels[i] && start < 0) start = i;
    else if (!labels[i] && start >= 0) {
      out.push([start, i]);
      start = -1;
    }
  }
  return out;
}
// one hit inside a fault credits the whole fault
export function adjust(labels, flags) {
  const out = [...flags];
  for (const [a, b] of segments(labels)) if (flags.slice(a, b).some(Boolean)) out.fill(1, a, b);
  return out;
}
export function prAuc(labels, scores, steps = 200) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const x of scores) {
    if (x < lo) lo = x;
    if (x > hi) hi = x;
  }
  const best = new Map();
  const at = (t) => {
    const c = counts(
      labels,
      scores.map((x) => (x >= t ? 1 : 0)),
    );
    best.set(c.recall, Math.max(best.get(c.recall) ?? 0, c.precision));
  };
  if (hi === lo) at(-Infinity);
  else for (let i = 0; i <= steps; i++) at(lo + ((hi - lo) * i) / steps);
  let area = 0;
  let r0 = 0;
  let p0 = 1;
  for (const r of [...best.keys()].sort((a, b) => a - b)) {
    const p = best.get(r);
    area += ((r - r0) * (p + p0)) / 2;
    r0 = r;
    p0 = p;
  }
  return area;
}
export const cutoff = (scores, quantile) => {
  const o = sorted(scores);
  return o[Math.min(Math.floor(o.length * quantile), o.length - 1)];
};

// fit on the first half, take the alarm level from that half's own scores, then judge the second half
export function run(id, train, test, options) {
  const d = DETECTORS[id].make(options).fit(train);
  return { id, detector: d, trained: d.score(train), scores: d.score(test) };
}
export function judge(r, labels, quantile) {
  const level = cutoff(r.trained, quantile);
  const flags = r.scores.map((x) => (x > level ? 1 : 0));
  return {
    level,
    flags,
    alerts: flags.reduce((a, b) => a + b, 0),
    strict: counts(labels, flags),
    adjusted: counts(labels, adjust(labels, flags)),
  };
}

// ── reading a file ──
export function parseCSV(text) {
  const head = text.slice(0, 4000).split('\n')[0];
  const sep = [',', ';', '\t'].reduce((a, b) => (head.split(b).length > head.split(a).length ? b : a));
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else q = false;
      } else cell += c;
    } else if (c === '"') q = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (c !== '\r') cell += c;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const [names = [], ...body] = rows.filter((r) => r.some((x) => x.trim()));
  return { names: names.map((n) => n.replace(/^\ufeff/, '').trim()), rows: body };
}
const number = (x) => {
  const v = String(x ?? '')
    .trim()
    .replace(/(\d),(?=\d{3}\b)/g, '$1');
  return v === '' ? NaN : Number(v);
};
const when = (x) => {
  const v = String(x ?? '').trim();
  if (/^\d{10}(\d{3})?$/.test(v)) return Number(v) * (v.length === 10 ? 1000 : 1);
  if (!/\d{4}/.test(v) || !/[-/:T]/.test(v)) return NaN;
  return Date.parse(
    /^\d{4}-\d\d-\d\d([T ]\d\d:\d\d(:\d\d(\.\d+)?)?)?$/.test(v)
      ? `${v.replace(' ', 'T')}${v.length > 10 ? 'Z' : ''}`
      : v,
  );
};
// which columns hold readings, which holds the time, and which marks known faults
export function readMetric(text, pick) {
  const { names, rows } = parseCSV(text);
  if (!rows.length) throw new Error('That file has no rows under its headings.');
  const share = (c, f) =>
    rows.slice(0, 200).filter((r) => Number.isFinite(f(r[c]))).length / Math.min(200, rows.length);
  const time = names.findIndex((_, c) => share(c, when) > 0.9);
  const label = names.findIndex((n) => /^(is_?)?anomal(y|ous)$|^label$/i.test(n));
  const kind = names.findIndex((n) => /^fault$/i.test(n));
  const numeric = names
    .map((n, c) => c)
    .filter((c) => c !== time && c !== label && c !== kind && share(c, number) > 0.8);
  if (!numeric.length) throw new Error('I couldn’t find a column of numbers in that file.');
  const col = pick !== undefined && numeric.includes(pick) ? pick : numeric[0];
  const out = {
    name: names[col],
    column: col,
    columns: numeric.map((c) => ({ c, name: names[c] })),
    time: [],
    values: [],
    labels: [],
    faults: [],
    skipped: 0,
  };
  for (const r of rows) {
    const v = number(r[col]);
    if (!Number.isFinite(v)) {
      out.skipped++;
      continue;
    }
    out.values.push(v);
    out.time.push(time >= 0 ? when(r[time]) : NaN);
    out.labels.push(label >= 0 && Number(r[label]) ? 1 : 0);
    out.faults.push(kind >= 0 ? r[kind] || '' : '');
  }
  if (out.values.length < 60)
    throw new Error(
      `That column has ${out.values.length} readings. I need at least 60 to learn what normal looks like.`,
    );
  return out;
}
// how many readings until the pattern repeats: the strongest peak of the series against a shifted copy of itself
export function findPeriod(values) {
  const n = Math.min(values.length, 4000);
  const v = values.slice(0, n);
  const mid = median(v);
  const dev = scaleOf(v.map((x) => Math.abs(x - mid))) || 1;
  const x = v.map((y) => Math.max(-4, Math.min(4, (y - mid) / dev)));
  const m = mean(x);
  const var0 = x.reduce((s, y) => s + (y - m) ** 2, 0) || 1;
  const r = [1];
  for (let lag = 1; lag <= Math.min(Math.floor(n / 3), 1500); lag++) {
    let s = 0;
    for (let i = lag; i < n; i++) s += (x[i] - m) * (x[i - lag] - m);
    r.push((s / var0) * (n / (n - lag)));
  }
  let best = null;
  for (let k = 3; k < r.length - 1; k++)
    if (r[k] > r[k - 1] && r[k] >= r[k + 1] && r[k] > 0.25 && (!best || r[k] > r[best] * 1.12)) best = k;
  return best;
}

// ── a metric with a daily rhythm and a weekend dip, by the recipe in tools/make_data.py, for the live view ──
export const usual = (i) => {
  const hour = i % 24;
  const day = Math.floor(i / 24) % 7;
  return 1800 * (1 + 0.45 * Math.sin((2 * Math.PI * (hour - 9)) / 24)) * (day >= 5 ? 0.62 : 1);
};
export const FAULTS = {
  spike: { name: 'Traffic spike', hours: 5, does: (v) => v * 3.4 },
  outage: { name: 'Outage', hours: 9, does: (v) => v * 0.25 },
  noisy: { name: 'Noisy sensor', hours: 14, noise: 0.18 },
  step: { name: 'Step up', hours: 40, does: (v) => v * 1.6 },
  creep: { name: 'Slow creep', hours: 72, does: (v, k) => v * (1 + k * 0.011) },
};
export function gauss(rnd = Math.random) {
  return Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
}
export const reading = (i, fault, k, rnd) => {
  const v = usual(i);
  return Math.max(0, Math.round((fault?.does?.(v, k) ?? v) * (1 + gauss(rnd) * (fault?.noise ?? 0.05)) * 10) / 10);
};
