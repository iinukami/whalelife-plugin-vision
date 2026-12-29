/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { root, temporaryDirectory } from './temporary-directory.ts';

type Gate = {
  linuxSources(): Map<string, Buffer>;
  linuxMarker(arch: string, approved: boolean): { binaryReleaseApproved: boolean; scope: string };
  requireLinuxRelease(input: { arch: string; out: string }): { version: string; arch: string };
};
const gate = await import(new URL('../scripts/check-linux-release.mjs', import.meta.url).href) as Gate;
const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n';
async function put(file: string, bytes: string | Buffer) {
  await mkdir(dirname(file), { recursive: true }); await writeFile(file, bytes);
}

// Synthesize the distribution offline using existing npm ci files. Never call
// a downloader, load code from the package under review, or write to dist/.
async function fixture(t: TestContext) {
  const { dir } = await temporaryDirectory(t);
  const out = join(dir, 'unpacked'), sources = gate.linuxSources();
  const files: Record<string, string> = {};
  const build = { version: JSON.parse(sources.get('package.json')!.toString()).version, node: process.version, platform: 'linux', arch: 'x64', files };
  const manifest = () => put(join(out, 'BUILD.json'), json(build));
  async function replace(name: string, data: string | Buffer) {
    await put(join(out, name), data); files[name] = hash(data); await manifest();
  }
  for (const [name, data] of sources) { await put(join(out, name), data); files[name] = hash(data); }
  for (const pkg of ['undici', 'detect-libc']) {
    const base = join(root, 'node_modules', pkg);
    for (const item of await readdir(base, { withFileTypes: true, recursive: true })) {
      if (!item.isFile()) continue;
      const path = join(item.parentPath, item.name), data = await readFile(path);
      const name = relative(root, path).replaceAll('\\', '/');
      await put(join(out, name), data); files[name] = hash(data);
    }
  }
  const marker = (approved: boolean) => replace('RELEASE-STATUS.json', json(gate.linuxMarker(build.arch, approved)));
  await marker(true);
  return { dir, out, build, marker, manifest, replace, check: () => gate.requireLinuxRelease({ arch: build.arch, out }) };
}

test('the offline gate is limited to Linux program files on each approved CPU', async t => {
  const f = await fixture(t);
  for (const arch of ['x64', 'arm64']) {
    f.build.arch = arch; await f.marker(true);
    assert.equal(f.check().arch, arch);
    const status = gate.linuxMarker(arch, true);
    assert.equal(status.scope, 'linux-program-only'); assert.equal(status.binaryReleaseApproved, false);
    assert.throws(() => gate.requireLinuxRelease({ arch: arch === 'x64' ? 'arm64' : 'x64', out: f.out }));
    await f.marker(false); assert.throws(f.check, /approval/);
    await f.replace('RELEASE-STATUS.json', json({ ...status, binaryReleaseApproved: true }));
    assert.throws(f.check, /approval/);
  }
  const runtime = await import(new URL('../scripts/prepare-runtime.mjs', import.meta.url).href) as {
    runtimeFor(target: string): { platform: string };
  };
  assert.equal(runtime.runtimeFor('win32-x64').platform, 'win32');
  for (const target of ['linux-x64', 'linux-arm64']) assert.throws(() => runtime.runtimeFor(target), /does not bundle/);
});

test('rewritten BUILD hashes cannot admit data, binaries, extra files, modified JS or altered source', async t => {
  const f = await fixture(t);
  for (const name of ['src/extra.ts', 'node_modules/undici/hidden.js', 'node_modules/sharp/build.node', 'runtime/ffmpeg/linux-x64/ffmpeg', 'data/private']) {
    // Use separate package copies for paths that leave unapproved directories behind.
    const copy = join(f.dir, 'extra-' + name.replaceAll('/', '-'));
    await cp(f.out, copy, { recursive: true });
    await put(join(copy, name), 'synthetic');
    await put(join(copy, 'BUILD.json'), json({ ...f.build, files: { ...f.build.files, [name]: hash('synthetic') } }));
    assert.throws(() => gate.requireLinuxRelease({ arch: 'x64', out: copy }), /Unexpected|dependency tree/);
  }
  for (const name of ['prepare-linux.mjs', 'package-lock.json', 'plugin.yaml', 'vendor/ffmpeg-linux.json', 'vendor/sharp-linux.json', 'node_modules/detect-libc/lib/detect-libc.js']) {
    const original = await readFile(join(f.out, name));
    await f.replace(name, 'modified'); assert.throws(f.check, /differs from source|dependency tree/);
    await f.replace(name, original);
  }
  await f.replace('src/index.ts', Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0]));
  assert.throws(f.check, /Binary content/);
  await unlink(join(f.out, 'src/index.ts')); delete f.build.files['src/index.ts']; await f.manifest();
  assert.throws(f.check, /Missing Linux package file/);
});

test('the build manifest must match file hashes, version and platform', async t => {
  const f = await fixture(t);
  f.build.files['src/index.ts'] = '0'.repeat(64); await f.manifest();
  assert.throws(f.check, /BUILD.json/);
  f.build.files['src/index.ts'] = hash(await readFile(join(f.out, 'src/index.ts')));
  f.build.version = '0.0.1'; await f.manifest();
  assert.throws(f.check, /BUILD.json/);
  f.build.version = JSON.parse((await readFile(join(f.out, 'package.json'))).toString()).version;
  f.build.platform = 'win32'; await f.manifest();
  assert.throws(f.check, /BUILD.json/);
});

test('changed source-side npm and Docker pins or plugin versions require review before a build', async t => {
  const { dir } = await temporaryDirectory(t);
  const sources = gate.linuxSources();
  for (const [name, data] of sources)
    await put(join(dir, name === 'prepare-linux.mjs' ? 'scripts/' + name : name), data);
  for (const name of ['scripts/check-linux-release.mjs', 'scripts/linux-dependencies.mjs'])
    await put(join(dir, name), await readFile(join(root, name)));
  const copy = await import(pathToFileURL(join(dir, 'scripts/check-linux-release.mjs')).href) as Gate;
  assert.equal(copy.linuxSources().size, sources.size);
  for (const [name, before, after] of [
    ['vendor/ffmpeg-linux.json', 'mwader/static-ffmpeg', 'unreviewed/other'],
    ['vendor/sharp-linux.json', 'registry.npmjs.org', 'example.invalid'],
    ['plugin.yaml', 'version: ', 'version: 999.'],
  ]) {
    const original = sources.get(name)!;
    await put(join(dir, name), original.toString().replace(before, after));
    assert.throws(copy.linuxSources, /manifest|version/);
    await put(join(dir, name), original);
  }
});
