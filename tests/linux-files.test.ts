/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdir, readdir, readFile, writeFile, symlink } from 'node:fs/promises';
import { temporaryDirectory } from './temporary-directory.ts';
import { filePlan, preparePart, validImages, validDecoder } from '../src/linux-files.ts';
import lock from '../package-lock.json' with { type: 'json' };

test('the two Linux architectures have one decoder each and four separately pinned npm trees', () => {
  const hashes = new Set<string>(), layers = new Set<string>();
  for (const arch of ['x64', 'arm64']) for (const family of ['glibc', 'musl']) {
    const plan = filePlan(arch, family);
    const suffix = (family === 'glibc' ? 'linux-' : 'linuxmusl-') + arch;
    assert.equal(plan.packages.length, 6);
    assert.equal(plan.release.version, '9.1');
    assert.equal(plan.release.repository, 'mwader/static-ffmpeg');
    assert.equal(plan.release.tag, '9.1-1');
    assert.ok(plan.packages.some(p => p.name === '@img/sharp-' + suffix));
    assert.ok(plan.packages.some(p => p.name === '@img/sharp-libvips-' + suffix));
    for (const p of plan.packages) {
      const dependency = lock.packages[('node_modules/' + p.name) as keyof typeof lock.packages];
      assert.ok('integrity' in dependency);
      assert.equal(p.integrity, dependency.integrity);
      assert.equal(p.url, dependency.resolved);
    }
    hashes.add(plan.selection.treeSha256);
    layers.add(plan.release.archiveSha256);
    assert.ok(plan.release.files.ffprobe.offset + plan.release.files.ffprobe.bytes <= plan.release.tarBytes);
  }
  assert.equal(hashes.size, 4);
  assert.equal(layers.size, 2);
  assert.throws(() => filePlan('ia32', 'glibc'));
  assert.throws(() => filePlan('x64', 'unknown'));
});

test('offline cache never contacts the network and damaged archives cannot populate a runtime', async t => {
  const { dir } = await temporaryDirectory(t);
  const plan = filePlan('x64', 'glibc', join(dir, 'data')), signal = new AbortController().signal;
  const opts = { signal, offline: dir, fetcher: async () => assert.fail('Unexpected network request') };
  await writeFile(join(dir, 'sharp-0.35.5.tgz'), Buffer.alloc(plan.packages[0].bytes));
  await writeFile(join(dir, plan.archiveName), 'truncated');
  await assert.rejects(preparePart(plan, 'images', opts), /checksum/);
  await assert.rejects(preparePart(plan, 'decoder', opts), /Invalid component/);
  assert.equal(await validImages(plan, signal), false);
  assert.equal(await validDecoder(plan, signal), false);
  assert.deepEqual(await readdir(plan.root), []);
});

test('preparation refuses redirected storage and never overwrites unrelated content', async t => {
  const { dir } = await temporaryDirectory(t);
  const data = join(dir, 'data'), outside = join(dir, 'untouched');
  await mkdir(outside);
  await writeFile(join(outside, 'marker'), 'preserve');
  await symlink(outside, data, process.platform === 'win32' ? 'junction' : 'dir');
  const plan = filePlan('arm64', 'musl', data);
  await assert.rejects(preparePart(plan, 'images', { signal: new AbortController().signal, offline: dir }), /Unsafe/);
  assert.deepEqual(await readdir(outside), ['marker']);
  assert.equal(await readFile(join(outside, 'marker'), 'utf8'), 'preserve');
});

test('Docker Hub redirects cannot forward the anonymous grant or choose arbitrary download hosts', async t => {
  const { dir } = await temporaryDirectory(t);
  const plan = filePlan('arm64', 'glibc', join(dir, 'data'));
  for (const next of ['http://production.cloudfront.docker.com/file', 'https://example.org/file',
    'https://production.cloudfront.docker.com/file']) {
    let requests = 0;
    const fetcher: typeof fetch = async (input, options) => {
      requests++;
      if (requests === 1) {
        assert.match(String(input), /^https:\/\/auth\.docker\.io\/token\?/);
        return Response.json({ token: 'synthetic-test-only' });
      }
      if (requests === 2) {
        assert.equal(new Headers(options?.headers).get('authorization'), 'Bearer synthetic-test-only');
        assert.equal(options?.redirect, 'manual');
        return new Response('', { status: 307, headers: { location: next } });
      }
      assert.equal(options?.redirect, 'error');
      assert.equal(new Headers(options?.headers).has('authorization'), false);
      return new Response('too short');
    };
    const valid = next === 'https://production.cloudfront.docker.com/file';
    await assert.rejects(preparePart(plan, 'decoder', { signal: new AbortController().signal, fetcher }),
      valid ? /Incomplete/ : /Unsupported Docker Hub/);
    assert.equal(requests, valid ? 3 : 2);
    assert.deepEqual(await readdir(plan.root), []);
  }
});

test('cancelling an explicit download removes staging and leaves the old tree intact', async t => {
  const { dir } = await temporaryDirectory(t), controller = new AbortController();
  const plan = filePlan('x64', 'glibc', join(dir, 'data'));
  await mkdir(plan.imageRoot, { recursive: true });
  await writeFile(join(plan.imageRoot, 'marker'), 'previous');
  const fetcher: typeof fetch = async () => { controller.abort(); return new Response('cancelled'); };
  await assert.rejects(preparePart(plan, 'images', { signal: controller.signal, fetcher }));
  assert.equal(await readFile(join(plan.imageRoot, 'marker'), 'utf8'), 'previous');
  assert.equal((await readdir(plan.root)).length, 1);
});
