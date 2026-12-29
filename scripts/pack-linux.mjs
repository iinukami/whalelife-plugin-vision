/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
// Offline, program-only store archive. Pack the exact bytes that passed the
// Linux allowlist and dependency checks; never walk a prepared installation.
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';
import { requireLinuxRelease } from './check-linux-release.mjs';

const [target, directory, ...extra] = process.argv.slice(2);
const arch = /^--target=linux-(x64|arm64)$/.exec(target)?.[1];
if (!arch || !directory || extra.length)
  throw Error('Usage: node scripts/pack-linux.mjs --target=linux-x64|linux-arm64 <new output directory>');
const out = fileURLToPath(new URL('../dist/linux-' + arch + '/vision/', import.meta.url));
const { version } = requireLinuxRelease({ arch, out });
const manifest = readFileSync(join(out, 'BUILD.json'));
const expected = JSON.parse(manifest).files;
const sha = data => createHash('sha256').update(data).digest('hex');
const chunks = [];
const files = [...Object.keys(expected), 'BUILD.json'].sort().map(path => {
  const bytes = path === 'BUILD.json' ? manifest : readFileSync(join(out, path));
  const sha256 = sha(bytes);
  if (path !== 'BUILD.json' && sha256 !== expected[path]) throw Error('Package changed during packing');
  chunks.push(bytes);
  return { path, size: bytes.length, sha256 };
});
requireLinuxRelease({ arch, out });
if (!manifest.equals(readFileSync(join(out, 'BUILD.json')))) throw Error('Build metadata changed during packing');
const inventory = Buffer.from(JSON.stringify({ format: 1, files }) + '\n');
const body = Buffer.concat([inventory, ...chunks]);
const archive = gzipSync(body, { level: 6 });
if (!gunzipSync(archive).equals(body)) throw Error('Archive verification failed');
const base = resolve(directory);
mkdirSync(base);
if (!lstatSync(base).isDirectory() || realpathSync(base) !== base) throw Error('Unexpected package output directory');
const asset = 'vision-' + version + '-linux-' + arch + '.wlpkg.gz';
writeFileSync(join(base, asset), archive, { flag: 'wx' });
writeFileSync(join(base, 'inventory.json'), inventory, { flag: 'wx' });
const result = { id: 'vision', version, platform: 'linux', arch, asset, sha256: sha(archive), sizeBytes: archive.length,
  inventorySha256: sha(inventory), buildSha256: sha(manifest), fileCount: files.length };
writeFileSync(join(base, 'package-info.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify(result));
