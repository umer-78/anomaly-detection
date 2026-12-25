// The demo's detectors and scoring against the Python package, on the project's own labelled metric.
// Run with: node --test tests/web/*.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  DETECTORS,
  FAULTS,
  PyRandom,
  adjust,
  counts,
  cutoff,
  findPeriod,
  judge,
  prAuc,
  readMetric,
  reading,
  run,
  segments,
} from '../../docs/anomaly.js';

const metric = readMetric(readFileSync(new URL('../../docs/data/server-requests.csv', import.meta.url), 'utf8'));
const want = JSON.parse(readFileSync(new URL('./expected.json', import.meta.url), 'utf8'));
const half = metric.values.length / 2;
const train = metric.values.slice(0, half);
const check = metric.values.slice(half);
const labels = metric.labels.slice(half);
const close = (a, b, why, by = 1e-6) =>
  assert.ok(Math.abs(a - b) <= by * Math.max(1, Math.abs(b)), `${why}: ${a} is not ${b}`);
const names = {
  seasonal: 'seasonal residual',
  forest: 'isolation forest',
  ewma: 'ewma',
  zscore: 'z-score',
  robust: 'robust z-score',
  iqr: 'iqr',
  random: 'random',
};

test('the random numbers are Python’s', () => {
  const rng = new PyRandom(3);
  [0.23796462709189137, 0.5442292252959519, 0.36995516654807925].forEach((v) => assert.equal(rng.random(), v));
});
test('the sample is read whole: 2,688 hours, 77 of them faulty, in 6 faults', () => {
  assert.equal(metric.values.length, 2688);
  assert.equal(metric.name, 'requests');
  assert.equal(
    metric.labels.reduce((a, b) => a + b, 0),
    77,
  );
  assert.equal(segments(metric.labels).length, 6);
});
for (const [id, name] of Object.entries(names))
  test(`${name} scores and judges like the Python one`, () => {
    const r = run(id, train, check);
    want.scores[name].forEach((v, i) => close(r.scores[i * 29], v, `score ${i * 29}`));
    for (const [q, level, alerts, precision, recall, f1, adjusted, auc] of want.results[name]) {
      const j = judge(r, labels, q);
      close(j.level, level, 'level');
      assert.equal(j.alerts, alerts, `alerts at ${q}`);
      close(j.strict.precision, precision, 'precision');
      close(j.strict.recall, recall, 'recall');
      close(j.strict.f1, f1, 'F1');
      close(j.adjusted.f1, adjusted, 'adjusted F1');
      if (q === 0.98) close(prAuc(labels, r.scores), auc, 'PR-AUC');
    }
  });
test('teaching the seasonal detector the week matches too', () => {
  const r = run('seasonal', train, check, { period: 168 });
  const [, , alerts, , recall] = want.results['seasonal residual 168'][0];
  const j = judge(r, labels, 0.98);
  assert.equal(j.alerts, alerts);
  close(j.strict.recall, recall, 'recall');
});
test('a huge outlier hides a smaller one from the z-score and not from the robust one', () => {
  const series = Array.from({ length: 300 }, (_, i) => 100 + (i % 7));
  series[100] = 250;
  for (const [size, plain, robust] of want.masking) {
    series[200] = size;
    close(DETECTORS.zscore.make().fit(series).score(series)[100], plain, 'z');
    close(DETECTORS.robust.make().fit(series).score(series)[100], robust, 'robust');
  }
});
test('point adjustment turns one hit into a whole fault', () => {
  const truth = [0, 0, 1, 1, 1, 0, 0, 0, 0, 0];
  const flags = [0, 0, 0, 1, 0, 0, 1, 0, 0, 0];
  close(counts(truth, flags).f1, 0.4, 'strict');
  close(counts(truth, adjust(truth, flags)).f1, 6 / 7, 'adjusted');
});
test('a flat series and a clean season raise nothing, and one spike in a clean season does', () => {
  const season = Array.from({ length: 240 }, (_, i) => 100 + 10 * Math.sin((2 * Math.PI * (i % 24)) / 24));
  for (const id of ['seasonal', 'zscore', 'robust', 'iqr', 'ewma'])
    assert.ok(
      DETECTORS[id]
        .make()
        .fit(Array(100).fill(5))
        .score(Array(100).fill(5))
        .every((x) => x === 0),
      id,
    );
  assert.ok(
    DETECTORS.seasonal
      .make()
      .fit(season)
      .score(season)
      .every((x) => x < 1e-6),
  );
  season[60] = 200;
  const s = DETECTORS.seasonal.make().fit(season).score(season);
  assert.equal(s.indexOf(Math.max(...s)), 60);
});
test('files: other separators, other names, thousands commas, blanks, and clear refusals', () => {
  const body = Array.from(
    { length: 80 },
    (_, i) =>
      `2026-01-${String(1 + Math.floor(i / 24)).padStart(2, '0')} ${String(i % 24).padStart(2, '0')}:00;shop-1;"1,${200 + i}"`,
  ).join('\n');
  const m = readMetric(`Date;Host;Visits\n${body}\n;;\n`);
  assert.equal(m.name, 'Visits');
  assert.equal(m.values[3], 1203);
  assert.equal(m.time[1] - m.time[0], 3600e3);
  assert.throws(() => readMetric('a,b\nx,y\n'), /column of numbers/);
  assert.throws(() => readMetric('time,v\n2026-01-01,4\n'), /at least 60/);
  assert.throws(() => readMetric('only a heading'), /no rows/);
});
test('the repeat length is found, and noise has none', () => {
  assert.equal(findPeriod(train) % 24, 0);
  assert.equal(
    findPeriod(Array.from({ length: 400 }, (_, i) => Math.sin((2 * Math.PI * i) / 12) * 5 + (i % 5) * 0.1)),
    12,
  );
  const rng = new PyRandom(1);
  assert.equal(findPeriod(Array.from({ length: 600 }, () => rng.random())), null);
});
test('live readings follow the recipe, and the faults change them', () => {
  const rng = new PyRandom(9);
  const rnd = () => rng.random();
  const avg = (f) => {
    let s = 0;
    for (let i = 0; i < 480; i++) s += reading(i, f, i % (f?.hours ?? 1), rnd);
    return s / 480;
  };
  const calm = avg(null);
  assert.ok(avg(FAULTS.spike) > calm * 3);
  assert.ok(avg(FAULTS.outage) < calm * 0.3);
  assert.ok(Math.abs(avg(FAULTS.noisy) / calm - 1) < 0.05);
  assert.ok(cutoff([1, 2, 3, 4], 0.98) === 4);
});
