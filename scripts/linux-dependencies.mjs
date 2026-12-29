/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import lock from '../package-lock.json' with { type: 'json' };

const root = fileURLToPath(new URL('../', import.meta.url));
const cache = resolve(root, '.artifacts/linux-deps');
const limit = 24 * 1024 * 1024;
const integrity = data => 'sha512-' + createHash('sha512').update(data).digest('base64');

// npm on the build machine selects only its own CPU and libc. A Linux store
// package must include both libc variants for exactly one architecture.
export function linuxPackages(arch) {
  if (!['x64', 'arm64'].includes(arch)) throw Error('Unsupported Linux architecture');
  const names = new Set(Object.keys(lock.packages[''].dependencies));
  for (const variant of ['linux', 'linuxmusl']) {
    for (const prefix of ['@img/sharp-', '@img/sharp-libvips-']) {
      const name = prefix + variant + '-' + arch;
      const item = lock.packages['node_modules/' + name];
      if (!item || item.version !== lock.packages['node_modules/sharp'].optionalDependencies[name]
        || !item.os?.includes('linux') || !item.cpu?.includes(arch)
        || !item.libc?.includes(variant === 'linux' ? 'glibc' : 'musl')) throw Error('Missing Linux dependency: ' + name);
      names.add(name);
    }
  }
  const packages = [];
  for (const name of names) {
    const item = lock.packages['node_modules/' + name];
    if (!item || item.dev || !/^(?:@[a-z0-9-]+\/)?[a-z0-9-]+$/.test(name)
      || !/^\d+\.\d+\.\d+$/.test(item.version) || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(item.integrity)
      || item.resolved !== 'https://registry.npmjs.org/' + name + '/-/' + basename(name) + '-' + item.version + '.tgz')
      throw Error('Invalid locked production dependency: ' + name);
    for (const dependency of Object.keys(item.dependencies ?? {})) names.add(dependency);
    packages.push({ ...item, name });
  }
  return packages;
}

async function directory(path) {
  const stat = await lstat(path);
  if (!stat.isDirectory() || stat.isSymbolicLink() || resolve(await realpath(path)) !== resolve(path))
    throw Error('Unsafe Linux dependency directory: ' + path);
}

async function archive(pkg) {
  const target = join(cache, basename(pkg.resolved));
  try {
    const stat = await lstat(target);
    if (!stat.isFile() || stat.size > limit) throw Error('Invalid dependency archive: ' + pkg.name);
    const data = await readFile(target);
    if (integrity(data) !== pkg.integrity) throw Error('Dependency cache checksum mismatch: ' + pkg.name);
    return data;
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const response = await fetch(pkg.resolved, { redirect: 'error', signal: AbortSignal.timeout(180_000) });
  if (!response.ok || !response.body) throw Error('Cannot download locked dependency: ' + pkg.name);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > limit) throw Error('Dependency archive too large: ' + pkg.name);
    chunks.push(chunk);
  }
  const data = Buffer.concat(chunks);
  if (integrity(data) !== pkg.integrity) throw Error('Dependency archive checksum mismatch: ' + pkg.name);
  const temp = join(cache, randomUUID() + '.tmp');
  try {
    await writeFile(temp, data, { flag: 'wx' });
    await rename(temp, target);
  } finally { await rm(temp, { force: true }); }
  return data;
}

// All locked npm tarballs use plain USTAR regular files below package/.
// Reject extensions and links outright instead of delegating path handling to
// a platform-specific tar. The SHA-512 check runs before inflation.
export function unpackFiles(data) {
  const tar = gunzipSync(data, { maxOutputLength: 48 * 1024 * 1024 });
  const files = new Map(), seen = new Set();
  let offset = 0;
  while (offset + 512 <= tar.length && tar[offset]) {
    const header = tar.subarray(offset, offset + 512);
    const field = (start, size) => header.toString('latin1', start, start + size).split('\0')[0];
    const name = field(0, 100), length = field(124, 12).trim();
    if (field(257, 6) !== 'ustar' || header[156] !== 48 || header[345] || !/^[0-7]+$/.test(length)
      || !name.startsWith('package/') || files.size >= 2048)
      throw Error('Unsupported npm archive entry');
    const path = name.slice(8);
    if (seen.has(path.toLowerCase()) || path.split('/').some(part =>
      !/^[a-zA-Z0-9_.-]+$/.test(part) || part.endsWith('.') || /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part)))
      throw Error('Unsafe npm archive path');
    const bytes = Number.parseInt(length, 8);
    offset += 512;
    if (offset + bytes > tar.length) throw Error('Truncated npm archive');
    files.set(path, tar.subarray(offset, offset + bytes));
    seen.add(path.toLowerCase());
    offset += Math.ceil(bytes / 512) * 512;
  }
  if (offset + 1024 > tar.length || tar.subarray(offset).some(byte => byte !== 0)) throw Error('Invalid npm archive trailer');
  return files;
}

function verifyFiles(pkg, files, arch) {
  const manifest = JSON.parse(files.get('package.json'));
  if (manifest.name !== pkg.name || manifest.version !== pkg.version || !manifest.license
    || (pkg.license && manifest.license !== pkg.license)) throw Error('Wrong npm package: ' + pkg.name);
  const libvips = pkg.name.startsWith('@img/sharp-libvips-');
  if (libvips) {
    // The original libvips npm tarball lists dependent licenses in README.md.
    if (!files.get('README.md')?.includes('## Licensing') || !files.has('versions.json'))
      throw Error('Missing libvips notices or versions');
  } else if (!files.has('LICENSE') && !files.has('LICENSE.md')) throw Error('Missing license: ' + pkg.name);
  if (!pkg.name.startsWith('@img/sharp-')) return;
  const libc = pkg.libc[0];
  if (!manifest.cpu?.includes(arch) || !manifest.os?.includes('linux') || !manifest.libc?.includes(libc))
    throw Error('Wrong Linux native dependency: ' + pkg.name);
  const path = libvips ? manifest.exports['./binary'].slice(2) : 'lib/' + basename(pkg.name) + '-' + pkg.version + '.node';
  const binary = files.get(path);
  if (!binary || binary.length < 64 || binary.readUInt32BE(0) !== 0x7f454c46 || binary[4] !== 2 || binary[5] !== 1
    || binary.readUInt16LE(18) !== (arch === 'x64' ? 62 : 183) || !binary.includes(libc === 'musl' ? 'libc.musl-' : 'libc.so.6'))
    throw Error('Missing or incompatible Linux ELF file: ' + pkg.name);
}

async function prepare(arch, modules) {
  const selected = linuxPackages(arch);
  for (const dir of [dirname(cache), cache]) {
    await mkdir(dir, { recursive: true });
    await directory(dir);
  }
  for (const pkg of selected) {
    const files = unpackFiles(await archive(pkg));
    verifyFiles(pkg, files, arch);
    if (!modules) continue;
    const destination = join(modules, pkg.name);
    for (const [name, bytes] of files) {
      const target = join(destination, name);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, bytes, { flag: 'wx' });
    }
  }
}

export async function copyLinuxDependencies(out, arch) {
  await directory(out);
  const modules = join(out, 'node_modules');
  // Only a newly created tree is acceptable, never merge a native install.
  await mkdir(modules);
  await prepare(arch, modules);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const arch of ['x64', 'arm64']) {
    await prepare(arch);
    console.log('Verified Linux ' + arch + ' dependency archives');
  }
}
