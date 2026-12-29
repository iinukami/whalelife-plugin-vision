/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
// Run from a writable, isolated working directory: node linux-smoke.mjs <path-to-vision>.
// No host, network access, model or system FFmpeg needed. Only test the supplied package.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';

assert.equal(process.argv.length, 3, 'Usage: node linux-smoke.mjs <path-to-vision>');
const root = await realpath(resolve(process.argv[2]));
const require = createRequire(join(root, 'index.ts'));
const plugin = name => import(pathToFileURL(join(root, 'src', name + '.ts')).href);
const [{ Vision }, { AudioEngine }, { analyzeMusic }, { pcmWav }, { OllamaManager }, { configOf }] =
  await Promise.all(['runtime', 'audio-engine', 'audio-music', 'audio-media', 'ollama-manager', 'types'].map(plugin));
const { imageEngine, initImages } = await plugin('image-engine');
await initImages(new AbortController().signal);
const sharp = imageEngine();
const { platform, arch } = process;
const windows = platform === 'win32' && arch === 'x64';
assert.ok(windows || (platform === 'linux' && ['x64', 'arm64'].includes(arch)), 'Unsupported test platform');
const summary = { platform, arch, node: process.version, sharp: sharp.versions.sharp, libvips: sharp.versions.vips };
if (!windows) {
  const libc = require('detect-libc');
  summary.libc = libc.familySync();
  summary.libcVersion = libc.versionSync();
  assert.ok(['glibc', 'musl'].includes(summary.libc), 'Cannot identify the actual Linux libc');
  const suffix = (summary.libc === 'musl' ? 'linuxmusl-' : 'linux-') + arch;
  const plan = (await plugin('linux-files')).nativePlan();
  const nativeRoot = join(plan.imageRoot, 'node_modules', '@img');
  assert.deepEqual((await readdir(join(root, 'node_modules'))).sort(), ['detect-libc', 'undici']);
  for (const prefix of ['sharp-', 'sharp-libvips-']) {
    const name = prefix + suffix;
    assert.equal(JSON.parse(await readFile(join(nativeRoot, name, 'package.json'), 'utf8')).name, '@img/' + name);
  }
  const maps = (await readFile('/proc/self/maps', 'utf8')).split('\n');
  assert.ok(maps.some(line => line.includes(join(nativeRoot, 'sharp-' + suffix) + '/') && line.endsWith('.node')),
    'sharp binding does not match the installed package, CPU or libc');
  assert.ok(maps.some(line => line.includes(join(nativeRoot, 'sharp-libvips-' + suffix) + '/') && line.includes('libvips-cpp.so')),
    'libvips does not match the installed package, CPU or libc');
  summary.nativeTarget = suffix;
}

// This original synthetic fixture avoids requiring an encoder in the decoder-only runtime.
// FFmpeg 9.0.2: concat 0.5 s red + 0.5 s blue at 64x48/4 fps, sine=440 Hz at 8 kHz,
// -c:v mpeg4 -threads 1 -pix_fmt yuv420p -c:a aac -b:a 8k -movflags +faststart -bitexact.
const video = gunzipSync(Buffer.from(`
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
wHMLAAA=
`, 'base64'), { maxOutputLength: 4096 });
assert.equal(createHash('sha256').update(video).digest('hex'), '5ff03a6de4fa3225db974507db54351eb8655fc36d3b2aa87884c0d964f0b196');

async function pixels(image, expectedChannels) {
  const { data, info } = await sharp(Buffer.from(image.base64, 'base64')).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height, info.channels], [image.width, image.height, 3]);
  assert.equal(image.frames.length, expectedChannels.length);
  return image.frames.map(({ rect: { x, y, width, height } }, i) => {
    assert.ok(x >= 0 && y >= 0 && x + width <= info.width && y + height <= info.height);
    const offset = ((y + Math.floor(height / 2)) * info.width + x + Math.floor(width / 2)) * 3;
    const rgb = [...data.subarray(offset, offset + 3)];
    assert.ok(rgb[expectedChannels[i]] > 190 && rgb[2 - expectedChannels[i]] < 65, 'Unexpected crop or frame colour');
    if (image.frames.length > 1) {
      let ink = 0;
      for (let row = Math.max(0, y - 28); row < y; row++) for (let col = x; col < x + width; col++) {
        if (data[(row * info.width + col) * 3] < 128) ink++;
      }
      assert.ok(ink > 20, 'Empty frame label on contact sheet');
    }
    return rgb;
  });
}

function checkMusic(result, start, hz) {
  assert.equal(result.status, 'completed', result.visualError?.code || result.audio.code || result.audio.tasks[0]?.code);
  assert.equal(result.audio.status, 'completed');
  const task = result.audio.tasks[0];
  assert.equal(task.backend, 'local');
  assert.equal(task.task, 'melody');
  const notes = task.evidence.details.notes;
  const found = notes?.findIndex(note => Math.abs(note.frequencyHz - hz) < 7);
  assert.ok(found >= 0, 'Decoded audio does not contain expected pitch');
  const segment = task.evidence.segments[found];
  assert.equal(segment.startSeconds, start + notes[found].startSeconds);
  assert.ok(segment.endSeconds > segment.startSeconds && segment.endSeconds <= result.audio.coverage.toSeconds);
  return notes[found].frequencyHz;
}

const base = resolve('.artifacts/tests');
const sessionId = 'vision-offline-synthetic';
const controller = new AbortController();
let dir, app, ollama;
try {
  await mkdir(base, { recursive: true });
  assert.equal(await realpath(base), base);
  dir = await mkdtemp(join(base, 'vision-offline-'));
  app = new Vision(join(dir, 'media'), configOf({ videoSampling: { mode: 'uniform', intervalSeconds: 0.5, maxFrames: 2 } }), controller.signal);
  const clips = [];
  app.audio = new AudioEngine(join(dir, 'audio'), undefined, controller.signal,
    () => assert.fail('No model connection permitted'), {
      music(wav, tasks, signal) {
        clips.push(wav);
        return analyzeMusic(wav, tasks, signal);
      },
    });
  ollama = new OllamaManager(join(dir, 'ollama'), controller.signal);
  await app.start();
  await app.audio.start();
  const status = app.status();
  assert.equal(status.decoder.ready, true, status.decoder.problem);
  assert.equal(status.imagePreparation, true);
  if (!windows) {
    assert.equal(app.fileStatus().phase, 'ready');
    assert.equal(status.decoder.version, '9.1');
    assert.equal(status.decoder.source, 'prepared');
    app.prepareFiles();
    assert.equal(app.fileStatus().phase, 'ready');
  }
  summary.version = status.version;
  summary.decoder = status.decoder;
  summary.capabilities = { screen: status.screen.supported, localSpeech: status.audio.local.supported, managedOllama: ollama.status().supported };
  assert.deepEqual(summary.capabilities, { screen: windows, localSpeech: windows, managedOllama: windows });
  assert.equal(status.audio.automaticFallback, false);
  if (!windows) {
    await assert.rejects(ollama.action('prepare'), { code: 'ollama_platform' });
    assert.throws(() => ollama.connection(), { code: 'ollama_platform' });
    await assert.rejects(app.audio.prepareResources(), { code: 'local_platform_unsupported' });
    await assert.rejects(app.screen.capture({}, controller.signal), { code: 'unsupported_platform' });
  }
  const offer = async (mime, bytes) => {
    const { mediaRef } = await app.offerMedia({ sessionId, mime, base64: bytes.toString('base64') });
    return { sessionId, mediaRef };
  };

  const raw = Buffer.alloc(64 * 32 * 3);
  for (let i = 0; i < 64 * 32; i++) raw[i * 3 + (i % 64 < 32 ? 0 : 2)] = 255;
  const png = await sharp(raw, { raw: { width: 64, height: 32, channels: 3 } }).png().toBuffer();
  const still = await offer('image/png', png);
  const crop = await app.prepare({ ...still, crop: { x: 0.5, y: 0, width: 0.5, height: 1 } });
  assert.deepEqual([crop.images[0].width, crop.images[0].height], [32, 32]);
  summary.cropRGB = (await pixels(crop.images[0], [2]))[0];
  await app.release(still);

  const movie = await offer('video/mp4', video);
  const result = await app.understand({ ...movie, visual: true, audio: ['melody'], maxImages: 1 });
  const pitch = checkMusic(result, 0, 440);
  assert.deepEqual(result.audio.coverage, { fromSeconds: 0, toSeconds: 1, nextFromSeconds: null });
  assert.equal(result.visual.images.length, 1);
  const sheet = result.visual.images[0];
  assert.deepEqual(result.visual.coverage.selectedTimes, [0.25, 0.75]);
  assert.deepEqual(sheet.frames.map(f => [f.index, f.atSeconds]), [[1, 0.25], [2, 0.75]]);
  summary.mp4 = { seconds: result.audio.coverage.toSeconds, selectedTimes: result.visual.coverage.selectedTimes,
    frameRGB: await pixels(sheet, [0, 2]), titleInk: true, pitchHz: pitch };
  if (!windows) {
    const partial = await app.understand({ ...movie, visual: true, audio: ['speech'], maxImages: 1 });
    assert.equal(partial.status, 'partial');
    assert.equal(partial.audio.tasks[0].code, 'local_platform_unsupported');
    assert.deepEqual(partial.visual.coverage.selectedTimes, [0.25, 0.75]);
    summary.mp4.localSpeech = partial.audio.tasks[0].code;
  }
  await app.release(movie);

  const pcm = Buffer.alloc(8000 * 2 * 1.5);
  for (let i = 0; i < pcm.length / 2; i++) pcm.writeInt16LE(Math.round(8192 * Math.sin(2 * Math.PI * 523.251 * i / 8000)), i * 2);
  const audio = await offer('audio/wav', pcmWav(pcm, 8000));
  const sound = await app.understand({ ...audio, audio: ['melody'], fromSeconds: 0.25, toSeconds: 1.25 });
  assert.equal(sound.visual, undefined);
  assert.deepEqual(sound.audio.coverage, { fromSeconds: 0.25, toSeconds: 1.25, nextFromSeconds: 1.25 });
  summary.wav = { ...sound.audio.coverage, pitchHz: checkMusic(sound, 0.25, 523.251) };
  assert.equal(clips.length, 2);
  for (const clip of clips) {
    assert.equal(clip.toString('ascii', 0, 4), 'RIFF');
    assert.deepEqual([clip.readUInt16LE(22), clip.readUInt32LE(24), clip.readUInt16LE(34), clip.readUInt32LE(40), clip.length],
      [1, 16000, 16, 32000, 32044]);
  }
  summary.pcmSamples = clips.map(clip => (clip.length - 44) / 2);
  await app.release(audio);
  assert.equal(app.status().items, 0);
} finally {
  controller.abort();
  const stopped = await Promise.allSettled([app?.stop(), ollama?.close()]);
  if (dir) {
    assert.equal(dirname(dir), base);
    assert.equal(await realpath(dir), dir);
    assert.ok(!(await lstat(dir)).isSymbolicLink());
    await rm(dir, { recursive: true, maxRetries: 3, retryDelay: 100 });
  }
  for (const entry of stopped) if (entry.status === 'rejected') throw entry.reason;
}
console.log(JSON.stringify({ ok: true, ...summary }));
