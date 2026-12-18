/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, movie, offer, png } from './helpers.ts';
import { AudioEngine } from '../src/audio-engine.ts';
import { audioDefaults, type AudioEvidence } from '../src/audio-types.ts';
import { pcmWav } from '../src/audio-media.ts';
import { ScreenCapture, screenDefaults } from '../src/screen.ts';
import { configOf, defaults, videoSamplingDefaults, videoSamplingSettingsOf, visualDefaults, visualSettingsOf,
  type VideoSamplingSettings } from '../src/types.ts';

const configured: VideoSamplingSettings = { mode: 'uniform', maxFrames: 30, intervalSeconds: 2, segmentSeconds: 60 };
const signal = () => new AbortController().signal;
function speechEngine() {
  const received: Buffer[] = [];
  const local: AudioEngine['adapters']['local'] = {
    async start() {}, status: () => ({ ready: true }) as any,
    async prepare() { throw Error('Synthetic tests must never prepare a model'); }, async stop() {},
    async transcribe(bytes) {
      received.push(bytes);
      return { text: 'SYNTHETIC_SPEECH', timing: 'segment', warnings: [],
        segments: [{ startSeconds: .1, endSeconds: .5, text: 'SYNTHETIC_SPEECH' }] } satisfies AudioEvidence;
    },
  };
  return { received, app: new AudioEngine('unused-mock-directory', audioDefaults, signal(),
    () => { throw Error('Synthetic tests must never resolve a host model'); }, { local }) };
}

test('video settings remain opt-in and preserve the existing visual defaults', () => {
  assert.deepEqual(configOf({}), defaults);
  assert.equal(Object.hasOwn(configOf({}), 'videoSampling'), false);
  assert.deepEqual(videoSamplingDefaults, { mode: 'smart', intervalSeconds: 2, segmentSeconds: 30 });
  assert.deepEqual(videoSamplingSettingsOf({}), videoSamplingDefaults);
  assert.deepEqual(visualSettingsOf({}), { detail: 'auto', layout: 'frames', focus: 'whole', maxFrames: 8, sampleFps: 2 });
  assert.deepEqual(configOf({ videoSampling: configured }).videoSampling, configured);
  for (const maxFrames of [2, 15, 30])
    assert.equal(videoSamplingSettingsOf({ maxFrames }).maxFrames, maxFrames);
  for (const mode of ['smart', 'uniform']) assert.equal(videoSamplingSettingsOf({ mode }).mode, mode);
  for (const intervalSeconds of [.25, 2, 60])
    assert.equal(videoSamplingSettingsOf({ intervalSeconds }).intervalSeconds, intervalSeconds);
  for (const segmentSeconds of [1, 30, 60])
    assert.equal(videoSamplingSettingsOf({ segmentSeconds }).segmentSeconds, segmentSeconds);
  for (const invalid of [null, [], { mode: 'random' }, { mode: null }, { maxFrames: 1 }, { maxFrames: 31 },
    { maxFrames: 15.5 }, { maxFrames: '30' }, { intervalSeconds: .249 }, { intervalSeconds: 60.01 },
    { intervalSeconds: NaN }, { intervalSeconds: Infinity }, { segmentSeconds: 0 }, { segmentSeconds: 61 },
    { segmentSeconds: 30.5 }, { segmentSeconds: '60' }])
    assert.throws(() => configOf({ videoSampling: invalid }));
  for (const maxFrames of [9, 15, 30]) assert.throws(() => visualSettingsOf({ maxFrames }));
});

test('video settings do not expand the screen frame limit or start real capture', async t => {
  let sourceCalls = 0;
  const screen = new ScreenCapture({ ...screenDefaults, enabled: true }, signal(), {
    platform: 'win32', source: async function* () { sourceCalls++; },
  });
  t.after(() => screen.stop());
  for (const maxFrames of [9, 15, 30])
    await assert.rejects(screen.capture({ mode: 'observe', seconds: 60 }, signal(), { ...visualDefaults, maxFrames }), { code: 'invalid_input' });
  assert.equal(sourceCalls, 0);
});

test('a 60-second configured video delivers all 30 frame mappings in one image and transcribes the matching range once', { timeout: 90_000 }, async t => {
  const f = await fixture(t, { videoSampling: configured }), audio = speechEngine();
  f.app.audio = audio.app;
  const ref = await offer(f.app, await movie(f.dir, 60), 'video/mp4');
  assert.equal(ref.info.kind, 'video');
  assert.equal(ref.info.durationSeconds, 60);
  const result = await f.app.understand({ sessionId: 'session-a', mediaRef: ref.mediaRef, visual: true, audio: ['speech'], maxImages: 1 });
  assert.equal(result.status, 'completed'); assert.equal(result.audio.status, 'completed');
  assert.equal(audio.received.length, 1, 'grouping video frames must not repeat speech transcription');
  assert.equal(audio.received[0].readUInt32LE(40), 60 * 32000);
  assert.deepEqual(result.audio.coverage, { fromSeconds: 0, toSeconds: 60, nextFromSeconds: null });
  const visual = result.visual!;
  assert.equal(visual.images.length, 1);
  assert.equal(visual.coverage.fromSeconds, 0); assert.equal(visual.coverage.toSeconds, 60);
  assert.equal(visual.coverage.nextFromSeconds, null); assert.equal(visual.coverage.sampleIntervalSeconds, 2);
  const frames = visual.images.flatMap(image => image.frames);
  assert.equal(frames.length, 30);
  assert.deepEqual(frames.map(frame => frame.index), Array.from({ length: 30 }, (_, i) => i + 1));
  assert.deepEqual(frames.map(frame => frame.atSeconds), visual.coverage.selectedTimes);
  assert.ok(visual.coverage.selectedTimes[0] < 2 && visual.coverage.selectedTimes.at(-1)! >= 58);
  for (let i = 1; i < frames.length; i++) assert.equal(frames[i].atSeconds! - frames[i - 1].atSeconds!, 2);
  const image = visual.images[0];
  for (const frame of frames) {
    assert.ok(frame.rect.x >= 0 && frame.rect.y >= 0 && frame.rect.width > 0 && frame.rect.height > 0);
    assert.ok(frame.rect.x + frame.rect.width <= image.width && frame.rect.y + frame.rect.height <= image.height);
  }
  assert.equal(new Set(frames.map(frame => `${frame.rect.x},${frame.rect.y}`)).size, 30);

  const range = await f.app.understand({ sessionId: 'session-a', mediaRef: ref.mediaRef, fromSeconds: 12, toSeconds: 18, maxImages: 1 });
  assert.equal(range.status, 'completed'); assert.equal(audio.received.length, 2);
  assert.deepEqual(range.audio.coverage, { fromSeconds: 12, toSeconds: 18, nextFromSeconds: 18 });
  assert.equal(audio.received[1].readUInt32LE(40), 6 * 32000);
  assert.equal(range.visual!.coverage.fromSeconds, 12); assert.equal(range.visual!.coverage.toSeconds, 18);
  assert.equal(range.visual!.coverage.selectedTimes.length, 3);
  assert.ok(range.visual!.coverage.selectedTimes.every(time => time >= 12 && time < 18));
  assert.equal(range.audio.tasks[0].evidence!.segments![0].startSeconds, 12.1);

  const tail = await f.app.understand({ sessionId: 'session-a', mediaRef: ref.mediaRef, fromSeconds: 56, maxImages: 1 });
  assert.deepEqual(tail.audio.coverage, { fromSeconds: 56, toSeconds: 60, nextFromSeconds: null });
  assert.equal(tail.visual!.coverage.fromSeconds, 56); assert.equal(tail.visual!.coverage.toSeconds, 60);
  const head = await f.app.prepare({ sessionId: 'session-a', mediaRef: ref.mediaRef, toSeconds: 4 });
  assert.equal(head.coverage.fromSeconds, 0); assert.equal(head.coverage.toSeconds, 4);
  assert.equal(head.coverage.selectedTimes.length, 2);

  const beforeSnapshot = audio.received.length;
  const snapshot = await f.app.understand({ sessionId: 'session-a', mediaRef: ref.mediaRef, atSeconds: 43 });
  assert.equal(snapshot.status, 'completed'); assert.equal(snapshot.audio.status, 'not_requested');
  assert.equal(snapshot.visual!.images.flatMap(image => image.frames).length, 1);
  assert.deepEqual(snapshot.visual!.coverage.selectedTimes, [43]);
  assert.equal(snapshot.visual!.coverage.fromSeconds, 43); assert.equal(snapshot.visual!.coverage.toSeconds, 43);
  await assert.rejects(f.app.understand({ sessionId: 'session-a', mediaRef: ref.mediaRef, atSeconds: 43, audio: ['speech'] }), { code: 'invalid_input' });
  assert.equal(audio.received.length, beforeSnapshot, 'single-frame requests must not start an audio backend');
});

test('video configuration leaves static images and the pure-audio 30-second default unchanged', async t => {
  const f = await fixture(t, { videoSampling: configured }), audio = speechEngine();
  f.app.audio = audio.app;
  const image = await offer(f.app, await png());
  const prepared = await f.app.prepare({ sessionId: 'session-a', mediaRef: image.mediaRef });
  assert.equal(prepared.images.length, 1); assert.equal(prepared.images[0].frames.length, 1);
  assert.equal(prepared.images[0].frames[0].atSeconds, null);
  assert.equal(prepared.coverage.fromSeconds, null); assert.equal(prepared.coverage.toSeconds, null);
  assert.deepEqual(prepared.coverage.selectedTimes, []);
  await assert.rejects(f.app.prepare({ sessionId: 'session-a', mediaRef: image.mediaRef, maxFrames: 30 }), { code: 'invalid_input' });

  const ref = await offer(f.app, pcmWav(Buffer.alloc(60 * 32000)), 'audio/wav');
  const result = await f.app.understand({ sessionId: 'session-a', mediaRef: ref.mediaRef });
  assert.equal(result.status, 'completed'); assert.equal(result.visual, undefined);
  assert.deepEqual(result.audio.coverage, { fromSeconds: 0, toSeconds: 30, nextFromSeconds: 30 });
  assert.equal(audio.received.length, 1); assert.equal(audio.received[0].readUInt32LE(40), 30 * 32000);
});
