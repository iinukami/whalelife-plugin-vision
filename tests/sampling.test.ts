import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectSamples, difference, uniformSamples } from '../src/sampling.ts';
import { configOf, defaults } from '../src/types.ts';
test('static sequence has bounded temporal checks and both interval endpoints', () => {
  const times = Array.from({ length: 61 }, (_, i) => i / 2);
  const result = selectSamples(times.map(() => new Uint8Array(30).fill(50)), times, 8);
  assert.deepEqual(result.samples.map(s => s.atSeconds), [0, 8, 16, 24, 30]);
  assert.equal(result.omittedCandidates, 0);
});
test('hard cut and continuous motion are both represented', () => {
  const result = selectSamples([0, 20, 40, 60, 80, 100, 240].map(v => new Uint8Array(30).fill(v)), [0,1,2,3,4,5,6], 8);
  assert.ok(result.samples.some(s => s.reason === 'motion'));
  assert.ok(result.samples.some(s => s.reason === 'cut'));
  assert.equal(difference(new Uint8Array([0,0]), new Uint8Array([255,255])), 1);
});
test('busy scene cap preserves interval start/end and reports omitted candidates', () => {
  const times = Array.from({ length: 100 }, (_, i) => i / 2);
  const result = selectSamples(times.map((_, i) => new Uint8Array(30).fill(i % 2 ? 255 : 0)), times, 8);
  assert.equal(result.samples.length, 8);
  assert.equal(result.samples[0].atSeconds, 0);
  assert.equal(result.samples.at(-1)!.atSeconds, 49.5);
  assert.equal(result.omittedCandidates, 92);
});
test('configuration keeps media limits and ignores obsolete decoder paths', () => {
  assert.deepEqual(configOf({}), defaults);
  assert.throws(() => configOf({ ttlSeconds: NaN }));
  assert.throws(() => configOf({ maxTotalMiB: 1 }));
  assert.deepEqual(configOf({ ffmpegPath: 'ffmpeg\n--extra', ffprobePath: null }), defaults);
  assert.deepEqual(configOf({ ttlSeconds: 60, ffmpegPath: 'C:/old/ffmpeg.exe' }), { ...defaults, ttlSeconds: 60 });
});

test('a small configurable budget still spans the entire dense sampling interval', () => {
  const times = Array.from({ length: 360 }, (_, i) => i / 6);
  const grids = times.map((_, i) => new Uint8Array(30).fill(i % 2 ? 255 : 0));
  for (const cap of [2, 3, 5, 8]) {
    const result = selectSamples(grids, times, cap);
    assert.ok(result.samples.length <= cap);
    assert.equal(result.samples[0].atSeconds, 0);
    assert.equal(result.samples.at(-1)!.atSeconds, 359 / 6);
    assert.ok(result.omittedCandidates > 0);
  }
});

test('sampling rejects fractional budgets and nonmonotonic or invalid times', () => {
  const grids = [new Uint8Array([0]), new Uint8Array([255])];
  assert.throws(() => selectSamples(grids, [0, 1], 2.5));
  assert.throws(() => selectSamples(grids, [1, 0], 2));
  assert.throws(() => selectSamples(grids, [0, Number.NaN], 2));
});

test('uniform sampling distributes the rounded target across the whole interval when capped', () => {
  const normal = uniformSamples(0, 30, 2, 30);
  assert.deepEqual(normal.samples.map(sample => sample.atSeconds), Array.from({ length: 15 }, (_, i) => 1 + 2 * i));
  assert.equal(normal.intervalSeconds, 2); assert.equal(normal.omittedCandidates, 0);
  const limited = uniformSamples(10, 70, .25, 15);
  assert.equal(limited.samples.length, 15); assert.equal(limited.samples[0].atSeconds, 12);
  assert.equal(limited.samples.at(-1)!.atSeconds, 68); assert.equal(limited.intervalSeconds, 4);
  assert.equal(limited.omittedCandidates, 225);
  const tiny = uniformSamples(0, .1, 2, 30);
  assert.equal(tiny.samples.length, 1); assert.ok(tiny.samples[0].atSeconds < .1);
});

test('uniform sampling rejects invalid time, interval and frame limits', () => {
  for (const args of [[0, 30, 0, 30], [0, 30, NaN, 30], [0, 0, 2, 30], [-1, 30, 2, 30],
    [0, Infinity, 2, 30], [0, 30, 2, 31], [0, 30, 2, 2.5]])
    assert.throws(() => uniformSamples(...args as [number, number, number, number]));
});
