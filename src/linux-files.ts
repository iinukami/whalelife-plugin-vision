/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { createGunzip } from 'node:zlib';
import images from '../vendor/sharp-linux.json' with { type: 'json' };
import decoders from '../vendor/ffmpeg-linux.json' with { type: 'json' };
import { unpackFiles } from './npm-archive.ts';

type Arch = keyof typeof decoders;
type Family = 'glibc' | 'musl';
export type FilePlan = ReturnType<typeof filePlan>;
export type FileOptions = {
  signal: AbortSignal;
  offline?: string;
  progress?: (bytes: number) => void;
  fetcher?: typeof fetch;
};
const packageRoot = fileURLToPath(new URL('../', import.meta.url));
const sha = (b: string | Buffer) => createHash('sha256').update(b).digest('hex');
export function filePlan(arch: string, family: string, data = join(packageRoot, 'data')) {
  if ((arch !== 'x64' && arch !== 'arm64') || (family !== 'glibc' && family !== 'musl'))
    throw Error('Unsupported Linux CPU or libc');
  const release = decoders[arch];
  const selection = images.sets[(arch + '-' + family) as keyof typeof images.sets];
  const packages = selection.packages.map(name => ({ name, ...images.assets[name as keyof typeof images.assets] }));
  const root = resolve(data, 'file-runtime');
  return { arch: arch as Arch, family: family as Family, root, release, selection, packages,
    imageRoot: join(root, 'sharp-' + selection.treeSha256.slice(0, 16)),
    decoderRoot: join(root, 'ffmpeg-' + release.archiveSha256.slice(0, 16)),
    imageBytes: packages.reduce((n, item) => n + item.bytes, 0),
    archiveName: 'ffmpeg-' + release.tag + '-' + arch + '.tar.gz' };
}
export function nativePlan() {
  if (process.platform !== 'linux' || !['x64', 'arm64'].includes(process.arch)) return;
  try {
    const family = createRequire(import.meta.url)('detect-libc').familySync();
    if (family === 'glibc' || family === 'musl') return filePlan(process.arch, family);
  } catch { /* A partial installation must not prevent the plugin from loading. */ }
}

async function directory(path: string) {
  if (!(await lstat(path)).isDirectory() || await realpath(path) !== resolve(path)) throw Error('Unsafe component directory');
}
async function regular(path: string, size: number) {
  const info = await lstat(path);
  if (!info.isFile() || info.nlink !== 1 || info.size !== size || await realpath(path) !== resolve(path))
    throw Error('Invalid component file');
}
async function digest(file: string, signal: AbortSignal) {
  const hash = createHash('sha256');
  for await (const data of createReadStream(file, { signal, highWaterMark: 256 * 1024 })) hash.update(data);
  return hash.digest('hex');
}

// Validate the entire selected npm tree, including JS loaders and package metadata,
// before requiring any files in the writable plugin data directory.
export async function validImages(plan: FilePlan, signal: AbortSignal, root = plan.imageRoot) {
  const tree: [string, number, string][] = [];
  async function visit(path: string, prefix: string) {
    await directory(path);
    for (const item of await readdir(path, { withFileTypes: true })) {
      signal.throwIfAborted();
      const file = join(path, item.name), name = prefix + item.name;
      if (item.isDirectory()) {
        if (name.length > 256) throw Error('Invalid component path');
        await visit(file, name + '/');
      } else {
        const stat = await lstat(file);
        if (!stat.isFile() || stat.nlink !== 1 || stat.size > 48 * 1024 * 1024 || tree.length >= plan.selection.fileCount)
          throw Error('Unexpected component');
        tree.push([name, stat.size, await digest(file, signal)]);
      }
    }
  }
  try {
    await visit(root, '');
    tree.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    return tree.length === plan.selection.fileCount && sha(JSON.stringify(tree)) === plan.selection.treeSha256;
  } catch { signal.throwIfAborted(); return false; }
}
export async function validDecoder(plan: FilePlan, signal: AbortSignal, root = plan.decoderRoot) {
  try {
    await directory(root);
    for (const [name, expected] of Object.entries(plan.release.files)) {
      const file = join(root, name);
      await regular(file, expected.bytes);
      if (await digest(file, signal) !== expected.sha256) return false;
    }
    return true;
  } catch { signal.throwIfAborted(); return false; }
}

async function registryLayer(plan: FilePlan, options: FileOptions) {
  const get = options.fetcher ?? fetch, { signal } = options;
  const repo = plan.release.repository;
  if (repo !== 'mwader/static-ffmpeg') throw Error('Unknown upstream');
  const response = await get('https://auth.docker.io/token?service=registry.docker.io&scope=repository:' + repo + ':pull',
    { signal, redirect: 'error' });
  if (!response.ok) throw Error('Cannot obtain anonymous Docker Hub access');
  const grant = await response.json() as { token?: string };
  if (!grant.token) throw Error('Docker Hub authorization unavailable');
  // Only the registry receives its own short-lived anonymous authorization.
  const layer = await get('https://registry-1.docker.io/v2/' + repo + '/blobs/sha256:' + plan.release.archiveSha256,
    { signal, redirect: 'manual', headers: { authorization: 'Bearer ' + grant.token } });
  if (![301, 302, 303, 307, 308].includes(layer.status)) return layer;
  await layer.body?.cancel();
  const location = new URL(layer.headers.get('location') ?? '');
  if (location.protocol !== 'https:' || location.username || location.password || location.port ||
    !(location.hostname.endsWith('.docker.com') || location.hostname.endsWith('.docker.io') ||
      location.hostname.endsWith('.r2.cloudflarestorage.com'))) throw Error('Unsupported Docker Hub download host');
  return get(location.href, { signal, redirect: 'error' });
}

async function acquire(folder: string, name: string, bytes: number, request: () => Promise<Response>, options: FileOptions) {
  const { signal, progress, offline } = options;
  signal.throwIfAborted();
  if (offline !== undefined) {
    const path = resolve(offline, name);
    await regular(path, bytes);
    return path;
  }
  const path = join(folder, name);
  const response = await request();
  if (response.status !== 200 || !response.body) { await response.body?.cancel(); throw Error('Component download failed'); }
  let length = 0;
  async function* bounded() {
    for await (const chunk of response.body!) {
      signal.throwIfAborted();
      length += chunk.length;
      if (length > bytes) throw Error('Unexpected component size');
      progress?.(chunk.length);
      yield chunk;
    }
    if (length !== bytes) throw Error('Incomplete component download');
  }
  await pipeline(bounded(), createWriteStream(path, { flags: 'wx', mode: 0o600 }), { signal });
  return path;
}

async function imagesFromUpstream(plan: FilePlan, temp: string, stage: string, options: FileOptions) {
  for (const item of plan.packages) {
    if (item.url !== 'https://registry.npmjs.org/' + item.name + '/-/' + basename(item.name) + '-' + item.version + '.tgz')
      throw Error('Unexpected npm source');
    const path = await acquire(temp, basename(item.url), item.bytes, () =>
      (options.fetcher ?? fetch)(item.url, { signal: options.signal, redirect: 'error' }), options);
    const bytes = await readFile(path, { signal: options.signal });
    if ('sha512-' + createHash('sha512').update(bytes).digest('base64') !== item.integrity) throw Error('npm checksum mismatch');
    for (const [name, contents] of unpackFiles(bytes)) {
      options.signal.throwIfAborted();
      const file = join(stage, 'node_modules', item.name, name);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, contents, { flag: 'wx' });
    }
  }
  if (!await validImages(plan, options.signal, stage)) throw Error('Image component validation failed');
}

// The upstream OCI layer contains docs and other files. Only the two fixed,
// independently hashed byte ranges are written. Archive names never become paths.
async function decoderFromUpstream(plan: FilePlan, temp: string, stage: string, options: FileOptions) {
  const { release } = plan, { signal } = options;
  const layer = await acquire(temp, plan.archiveName, release.archiveBytes, () => registryLayer(plan, options), options);
  if (await digest(layer, signal) !== release.archiveSha256) throw Error('FFmpeg layer checksum mismatch');
  const hash = createHash('sha256');
  const files = Object.entries(release.files);
  let offset = 0;
  await pipeline(createReadStream(layer), createGunzip({ chunkSize: 256 * 1024 }), async function(data) {
    for await (const chunk of data) {
      signal.throwIfAborted();
      const end = offset + chunk.length;
      if (end > release.tarBytes) throw Error('Invalid layer size');
      hash.update(chunk);
      for (const [name, item] of files) {
        const start = Math.max(offset, item.offset), last = Math.min(end, item.offset + item.bytes);
        if (start < last) await writeFile(join(stage, name), chunk.subarray(start - offset, last - offset),
          { flag: start === item.offset ? 'wx' : 'a', mode: 0o700 });
      }
      offset = end;
    }
  }, { signal });
  if (offset !== release.tarBytes || hash.digest('hex') !== release.tarSha256 || !await validDecoder(plan, signal, stage))
    throw Error('Invalid extracted decoder');
}

export async function preparePart(plan: FilePlan, part: 'images' | 'decoder', options: FileOptions) {
  const { signal } = options;
  signal.throwIfAborted();
  const images = part === 'images';
  if (await (images ? validImages : validDecoder)(plan, signal)) return;
  for (const path of [dirname(plan.root), plan.root]) {
    try { await mkdir(path, { mode: 0o700 }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
    await directory(path);
  }
  const target = images ? plan.imageRoot : plan.decoderRoot;
  const temp = await mkdtemp(join(plan.root, '.prepare-'));
  try {
    const stage = join(temp, 'verified');
    await mkdir(stage);
    await (images ? imagesFromUpstream : decoderFromUpstream)(plan, temp, stage, options);
    signal.throwIfAborted();
    await directory(plan.root);
    await directory(temp);
    // Replace a damaged directory only after the staged replacement passes.
    // Quarantine its contents instead of deleting unknown files.
    let previous: string | undefined;
    try {
      await directory(target);
      const backup = join(plan.root, '.damaged-' + randomUUID());
      await rename(target, backup);
      previous = backup;
    } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
    try { await rename(stage, target); }
    catch (error) { if (previous) await rename(previous, target); throw error; }
  } finally {
    await directory(temp);
    if (dirname(temp) === plan.root) await rm(temp, { recursive: true, force: true });
  }
}
