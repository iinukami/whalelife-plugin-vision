/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { root, temporaryDirectory } from './temporary-directory.ts';

type LinuxDependencies = {
  linuxPackages: (arch: string) => { name: string; resolved: string; cpu?: string[]; libc?: string[] }[];
  unpackFiles: (data: Buffer) => Map<string, Buffer>;
  copyLinuxDependencies: (out: string, arch: string) => Promise<void>;
};
const script = 'scripts/linux-dependencies.mjs';
const { linuxPackages, unpackFiles } = await import(pathToFileURL(join(root, script)).href) as LinuxDependencies;

test('each Linux target includes both native sharp/libvips pairs and no foreign native packages', () => {
  for (const arch of ['x64', 'arm64']) {
    const packages = linuxPackages(arch);
    const native = packages.filter(item => item.cpu);
    assert.equal(native.length, 4);
    for (const libc of ['glibc', 'musl']) {
      const pair = native.filter(item => item.libc?.includes(libc));
      assert.equal(pair.length, 2);
      assert.ok(pair.every(item => item.cpu?.length === 1 && item.cpu[0] === arch));
      assert.equal(pair.filter(item => item.name.includes('libvips')).length, 1);
    }
    assert.ok(packages.some(item => item.name === 'detect-libc'));
    assert.ok(!packages.some(item => /wasm|typescript|@types/.test(item.name)));
  }
  assert.throws(() => linuxPackages('ia32'), /Unsupported/);
});

test('dependency extraction rejects links, path escapes and duplicate names on case-insensitive hosts', () => {
  const header = (name: string, type = '0') => {
    const data = Buffer.alloc(512);
    data.write(name);
    data.write('0000000000 ', 124);
    data.write(type, 156);
    data.write('ustar', 257);
    return data;
  };
  const archive = (...entries: Buffer[]) => gzipSync(Buffer.concat([...entries, Buffer.alloc(1024)]));
  for (const invalid of ['../outside', 'package/../outside', 'package/C:foo', 'package/sub\\..\\foo',
    'package//abs', 'package/.', 'package/dir/aux.txt'])
    assert.throws(() => unpackFiles(archive(header(invalid))), /npm archive/);
  for (const type of ['1', '2', 'x', 'L']) assert.throws(() => unpackFiles(archive(header('package/name', type))), /npm archive/);
  assert.throws(() => unpackFiles(archive(header('package/foo'), header('package/FOO'))), /npm archive/);
  assert.deepEqual([...unpackFiles(archive(header('package/lib/a.js'))).keys()], ['lib/a.js']);
});

test('a corrupt cached archive fails offline before unpacking and the builder never merges an existing native tree', async t => {
  const { dir } = await temporaryDirectory(t);
  const out = join(dir, 'out'), cache = join(dir, '.artifacts/linux-deps');
  await mkdir(join(dir, 'scripts'));
  await mkdir(out);
  await mkdir(cache, { recursive: true });
  await copyFile(join(root, script), join(dir, script));
  await copyFile(join(root, 'package-lock.json'), join(dir, 'package-lock.json'));
  const api = await import(pathToFileURL(join(dir, script)).href) as LinuxDependencies;
  for (const pkg of api.linuxPackages('x64')) {
    const archive = new URL(pkg.resolved).pathname.split('/').at(-1)!;
    await writeFile(join(cache, archive), 'not a verified archive');
  }
  await assert.rejects(api.copyLinuxDependencies(out, 'x64'), /cache checksum mismatch/);
  assert.deepEqual(await readdir(join(out, 'node_modules')), []);
  await assert.rejects(api.copyLinuxDependencies(out, 'x64'), { code: 'EEXIST' });
});
