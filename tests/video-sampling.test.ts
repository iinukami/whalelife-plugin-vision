/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { fixture, ffmpeg, offer, png, gif } from './helpers.ts';
import { runProcess } from '../src/process.ts';
import type { PreparedMedia } from '../src/types.ts';

async function timelineMovie(dir: string, duration = 30) {
  const target = join(dir, 'synthetic-timeline.mp4');
  await runProcess(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    '-f', 'lavfi', '-i', `color=c=red:s=160x90:r=2:d=${duration / 2}`,
    '-f', 'lavfi', '-i', `color=c=blue:s=160x90:r=2:d=${duration / 2}`,
    '-filter_complex_threads', '1', '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]',
    '-map', '[v]', '-t', String(duration), '-an', '-c:v', 'libx264', '-threads', '1',
    '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', target],
    new AbortController().signal, 65536);
  return readFile(target);
}
async function verifyFrames(result: PreparedMedia, times: number[], maxImages: number) {
  assert.ok(result.images.length <= maxImages);
  const frames = result.images.flatMap(image => image.frames);
  assert.deepEqual(frames.map(frame => frame.index), times.map((_, i) => i + 1));
  assert.deepEqual(frames.map(frame => frame.atSeconds), times);
  assert.deepEqual(result.coverage.selectedTimes, times);
  let bytes = 0;
  for (const image of result.images) {
    const data = Buffer.from(image.base64, 'base64'); bytes += data.length;
    assert.ok(data.length <= 4 * 1024 ** 2);
    const metadata = await sharp(data).metadata();
    assert.equal(metadata.width, image.width); assert.equal(metadata.height, image.height);
    for (const frame of image.frames) {
      assert.ok(frame.rect.x >= 0 && frame.rect.y >= 0);
      assert.ok(frame.rect.x + frame.rect.width <= image.width && frame.rect.y + frame.rect.height <= image.height);
    }
  }
  assert.ok(bytes <= 8 * 1024 ** 2);
  const first = result.images[0], firstFrame = first.frames[0];
  const last = result.images.at(-1)!, lastFrame = last.frames.at(-1)!;
  const statsOf = async (image: typeof first, frame: typeof firstFrame) => sharp(await sharp(Buffer.from(image.base64, 'base64'))
    .extract({ left: frame.rect.x, top: frame.rect.y, width: frame.rect.width, height: frame.rect.height }).toBuffer()).stats();
  const begin = await statsOf(first, firstFrame), end = await statsOf(last, lastFrame);
  assert.ok(begin.channels[0].mean > begin.channels[2].mean + 40, 'first half has actual red pixels');
  assert.ok(end.channels[2].mean > end.channels[0].mean + 40, 'late frames retain actual blue pixels');
}

test('saved uniform settings produce 15 real frames across 30 seconds through the unchanged prepare call', async t => {
  const f = await fixture(t, { videoSampling: { mode: 'uniform', maxFrames: 15, intervalSeconds: 2, segmentSeconds: 30 } });
  const media = await offer(f.app, await timelineMovie(f.dir), 'video/mp4');
  const result = await f.app.prepare({ sessionId: 'session-a', mediaRef: media.mediaRef });
  await verifyFrames(result, Array.from({ length: 15 }, (_, i) => 1 + i * 2), 8);
  assert.equal(result.images.length, 8); assert.equal(result.coverage.toSeconds, 30);
  assert.equal(result.coverage.nextFromSeconds, null); assert.equal(result.coverage.sampleIntervalSeconds, 2);
  assert.match(result.warnings.join(' '), /分组拼图/);
});

test('30 selected frames over 60 seconds fit 1, 2 or 16 image slots without losing indices or the latter half', async t => {
  const f = await fixture(t, { videoSampling: { mode: 'uniform', maxFrames: 15, intervalSeconds: 2, segmentSeconds: 60 } });
  const media = await offer(f.app, await timelineMovie(f.dir, 60), 'video/mp4');
  for (const maxImages of [1, 2, 16]) {
    const result = await f.app.prepare({ sessionId: 'session-a', mediaRef: media.mediaRef,
      sampleIntervalSeconds: 2, maxFrames: 30, maxImages });
    await verifyFrames(result, Array.from({ length: 30 }, (_, i) => 1 + i * 2), maxImages);
    assert.equal(result.images.length, maxImages === 16 ? 15 : maxImages); assert.equal(result.coverage.sampleIntervalSeconds, 2);
    assert.equal(result.coverage.toSeconds, 60); assert.equal(result.coverage.nextFromSeconds, null);
    assert.equal(result.coverage.omittedCandidates, 0);
  }
});

test('video default duration and capped sampling retain the requested segment and explicit overrides', async t => {
  const f = await fixture(t, { videoSampling: { mode: 'uniform', maxFrames: 15, intervalSeconds: 1, segmentSeconds: 60 } });
  const media = await offer(f.app, await timelineMovie(f.dir, 60), 'video/mp4');
  const full = await f.app.prepare({ sessionId: 'session-a', mediaRef: media.mediaRef, maxImages: 2 });
  await verifyFrames(full, Array.from({ length: 15 }, (_, i) => 2 + i * 4), 2);
  assert.equal(full.coverage.toSeconds, 60); assert.equal(full.coverage.sampleIntervalSeconds, 4);
  assert.equal(full.coverage.omittedCandidates, 45);
  const explicit = await f.app.prepare({ sessionId: 'session-a', mediaRef: media.mediaRef, fromSeconds: 20, toSeconds: 40,
    sampleIntervalSeconds: 2, maxFrames: 30, maxImages: 2 });
  await verifyFrames(explicit, Array.from({ length: 10 }, (_, i) => 21 + i * 2), 2);
  assert.equal(explicit.coverage.nextFromSeconds, 40);
  const revisit = await f.app.prepare({ sessionId: 'session-a', mediaRef: media.mediaRef, atSeconds: 45 });
  assert.equal(revisit.images.length, 1); assert.deepEqual(revisit.coverage.selectedTimes, [45]);
  assert.equal(revisit.coverage.sampleIntervalSeconds, null); assert.equal(revisit.detail, 'detail');
});

test('video sampling settings do not change still images, animations or the default smart path', async t => {
  const f = await fixture(t, { videoSampling: { mode: 'uniform', maxFrames: 30, intervalSeconds: .25, segmentSeconds: 60 } });
  const still = await offer(f.app, await png()), animation = await offer(f.app, await gif(), 'image/gif');
  const image = await f.app.prepare({ sessionId: 'session-a', mediaRef: still.mediaRef });
  assert.equal(image.images.length, 1); assert.equal(image.coverage.sampled, false);
  const animated = await f.app.prepare({ sessionId: 'session-a', mediaRef: animation.mediaRef });
  assert.deepEqual(animated.coverage.selectedTimes, [0, .5]); assert.equal(animated.coverage.sampleIntervalSeconds, .5);
  const media = await offer(f.app, await timelineMovie(f.dir), 'video/mp4');
  const smart = await f.app.prepare({ sessionId: 'session-a', mediaRef: media.mediaRef, sampling: 'smart', maxFrames: 8 });
  assert.equal(smart.coverage.selectedTimes[0], 0); assert.equal(smart.coverage.selectedTimes.at(-1), 29.5);
  assert.ok(smart.images.length <= 8); assert.equal(smart.coverage.sampleIntervalSeconds, .5);
  for (const options of [{ sampling: 'other' }, { maxFrames: 31 }, { sampleIntervalSeconds: 0 },
    { sampleIntervalSeconds: NaN }, { maxImages: 0 }, { maxImages: 17 }, { maxImages: 1.5 }])
    await assert.rejects(f.app.prepare({ sessionId: 'session-a', mediaRef: media.mediaRef, ...options } as any), { code: 'invalid_input' });
});
