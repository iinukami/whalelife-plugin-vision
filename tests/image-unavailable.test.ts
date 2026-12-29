/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { temporaryDirectory } from './temporary-directory.ts';

if (process.argv[2] === '--without-sharp') {
  // Intercept both ESM imports and createRequire only in this child. Keep the
  // real plugin entry point, bundled ffprobe/FFmpeg and music worker intact.
  let blocked = false;
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === 'sharp') {
        blocked = true;
        throw Error('Synthetic unavailable native library');
      }
      return nextResolve(specifier, context);
    },
  });
  try {
    const { apply } = await import('../index.ts');
    assert.equal(typeof apply, 'function');
    const { Vision } = await import('../src/runtime.ts');
    const { defaults } = await import('../src/types.ts');
    const { AudioEngine } = await import('../src/audio-engine.ts');
    const { pcmWav } = await import('../src/audio-media.ts');
    const root = process.argv[3], sessionId = 'no-sharp';
    const app = new Vision(join(root, 'media'), defaults, new AbortController().signal);
    try {
      await app.start();
      app.audio = new AudioEngine(join(root, 'local'), undefined, app.signal, () => assert.fail('Unexpected model lookup'));
      await app.audio.start();
      assert.equal(app.status().imagePreparation, false);
      assert.equal(blocked, true);
      const { ScreenCapture, screenDefaults } = await import('../src/screen.ts');
      const screen = new ScreenCapture({ ...screenDefaults, enabled: true }, app.signal, {
        platform: 'win32', source: async function* () { assert.fail('Unexpected capture'); },
      });
      assert.equal(screen.status().ready, false);
      await assert.rejects(screen.capture({}, app.signal), { code: 'image_unavailable' });
      assert.equal(app.status().decoder.ready, true);
      await assert.rejects(app.offerMedia({ sessionId, mime: 'image/png',
        base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=' }),
      { code: 'image_unavailable' });

      // Decode and resample a synthetic 8 kHz A4 tone on the unaffected route.
      const pcm = Buffer.alloc(3 * 8000 * 2);
      for (let i = 0; i < pcm.length / 2; i++) pcm.writeInt16LE(Math.round(12000 * Math.sin(2 * Math.PI * 440 * i / 8000)), i * 2);
      const audio = await app.offerMedia({ sessionId, mime: 'audio/wav', base64: pcmWav(pcm, 8000).toString('base64') });
      const result = await app.understand({ sessionId, mediaRef: audio.mediaRef, fromSeconds: .5, toSeconds: 2.5, audio: ['melody'] });
      assert.equal(result.status, 'completed');
      assert.deepEqual(result.audio.coverage, { fromSeconds: .5, toSeconds: 2.5, nextFromSeconds: 2.5 });
      const notes = result.audio.tasks[0].evidence?.details?.notes as { frequencyHz: number }[];
      assert.ok(notes.some(note => Math.abs(note.frequencyHz - 440) < 5));
    } finally { await app.stop(); }
  } finally { hooks.deregister(); }
} else {
  test('unavailable native sharp leaves real FFmpeg audio decoding and local melody analysis usable', async t => {
    const { dir } = await temporaryDirectory(t);
    await promisify(execFile)(process.execPath, [import.meta.filename, '--without-sharp', dir],
      { cwd: dir, windowsHide: true, timeout: 60_000 });
  });
}
