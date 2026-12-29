/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unpackFiles } from '../src/npm-archive.ts';
import lock from '../package-lock.json' with { type: 'json' };
export { unpackFiles };

const root = fileURLToPath(new URL('../', import.meta.url));
const cache = resolve(root, '.artifacts/linux-deps');
const limit = 24 * 1024 * 1024;
const integrity = data => 'sha512-' + createHash('sha512').update(data).digest('base64');

export function lockedPackage(name) {
  const item = lock.packages['node_modules/' + name];
  if (!item || item.dev || !/^(?:@[a-z0-9-]+\/)?[a-z0-9-]+$/.test(name)
    || !/^\d+\.\d+\.\d+$/.test(item.version) || !/^sha512-[A-Za-z0-9+/]{86}==$/.test(item.integrity)
    || item.resolved !== 'https://registry.npmjs.org/' + name + '/-/' + basename(name) + '-' + item.version + '.tgz')
    throw Error('Invalid locked production dependency: ' + name);
  return { ...item, name };
}

// Linux ships only the HTTP client and libc detector. The user can prepare
// the native image and decoder components separately on the target system.
export function linuxPackages(arch) {
  if (!['x64', 'arm64'].includes(arch)) throw Error('Unsupported Linux architecture');
  return ['undici', 'detect-libc'].map(name => {
    const pkg = lockedPackage(name);
    if (pkg.cpu || pkg.libc || pkg.os || pkg.hasInstallScript || pkg.dependencies || pkg.optionalDependencies)
      throw Error('Review changed Linux program dependency: ' + name);
    return pkg;
  });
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

function verifyFiles(pkg, files) {
  const manifest = JSON.parse(files.get('package.json'));
  const license = pkg.name === 'undici' ? 'MIT' : 'Apache-2.0';
  if (manifest.name !== pkg.name || manifest.version !== pkg.version || manifest.license !== license
    || !files.has('LICENSE') || (pkg.license && pkg.license !== license)) throw Error('Wrong npm package: ' + pkg.name);
}

async function prepare(arch, modules) {
  const selected = linuxPackages(arch);
  for (const dir of [dirname(cache), cache]) {
    await mkdir(dir, { recursive: true });
    await directory(dir);
  }
  for (const pkg of selected) {
    const files = unpackFiles(await archive(pkg));
    verifyFiles(pkg, files);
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
