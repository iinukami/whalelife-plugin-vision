/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import buildLock from '../package-lock.json' with { type: 'json' };
import { linuxPackages, lockedPackage } from './linux-dependencies.mjs';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const sourcePaths = [
  'index.ts', 'plugin.yaml', 'package.json', 'package-lock.json', 'prepare-linux.mjs',
  'README.md', 'CONTRACT.md', 'CORE-REQUEST.md', 'LICENSE', 'LICENSE-ADDITIONAL', 'NOTICE.md', 'THIRD_PARTY_NOTICES.md',
  ...[
    'audio-cloud.ts', 'audio-engine.ts', 'audio-local.ts', 'audio-media.ts', 'audio-music-worker.ts',
    'audio-music.ts', 'audio-types.ts', 'capture-screen.ps1', 'decoder.ts', 'focus.ts', 'frame-label.ts',
    'image-engine.ts', 'index.ts', 'linux-files.ts', 'local-vision.ts', 'media.ts', 'npm-archive.ts',
    'ollama-console.mjs', 'ollama-install.ts', 'ollama-manager.ts', 'ollama-process.ts', 'page.ts', 'process.ts',
    'runtime.ts', 'sampling.ts', 'screen-tool.ts', 'screen.ts', 'store.ts', 'types.ts', 'understand-tool.ts',
    'view-tool.ts', 'visual-route.ts', 'visual-tool-scope.ts',
  ].map(name => 'src/' + name),
  ...[
    'ffmpeg.json', 'ffmpeg-linux.json', 'sharp-linux.json', 'ffmpeg-source-review.json', 'ollama.json', 'sensevoice.json',
    'FFMPEG-INSTALL.md', 'FFMPEG-SOURCE-REVIEW.md', 'LINUX-COMPONENTS.md', 'WINDOWS-IMAGE-SOURCES.md', 'SOURCES.md',
  ].map(name => 'vendor/' + name),
];

// Offline pins from the two SHA-512-verified npm archives. Recalculate with
// dependencyDigest after inspecting the unpacked trees on a dependency update.
const trees = {
  undici: 'cdbcc552397de6473c6a9113790cf6e2e0d0e049b15012743fba1b26f3798eeb',
  'detect-libc': 'd7d78143cb9383826478a7a319b296e75a7ad12d276ccaf9d8f571413667232c',
};
export function dependencyDigest(pkg, entries) {
  const rows = [...entries].map(([name, data]) => name + ' ' + sha(data)).sort();
  return sha([pkg.name, pkg.version, pkg.integrity, ...rows].join('\n'));
}
function textFile(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 4 * 1024 * 1024 || realpathSync(path) !== resolve(path))
    throw Error('Unexpected or linked Linux file: ' + path);
  const data = readFileSync(path);
  if (!isUtf8(data) || data.includes(0)) throw Error('Binary content in Linux program: ' + path);
  return data;
}

function verifyMetadata(files) {
  const json = file => JSON.parse(files.get(file).toString('utf8'));
  const pkg = json('package.json'), lock = json('package-lock.json'), main = lock.packages[''];
  const version = pkg.version;
  if (pkg.name !== 'whalelife-plugin-vision' || !/^\d+\.\d+\.\d+$/.test(version)
    || lock.lockfileVersion !== 3 || !isDeepStrictEqual(lock, buildLock)
    || [lock, main].some(p => p.name !== pkg.name || p.version !== version)
    || main.license !== pkg.license || !isDeepStrictEqual(main.engines, pkg.engines)
    || !isDeepStrictEqual(main.dependencies, pkg.dependencies) || !isDeepStrictEqual(main.devDependencies, pkg.devDependencies)
    || pkg.dependencies.undici !== lockedPackage('undici').version || pkg.dependencies.sharp !== lockedPackage('sharp').version
    || !isDeepStrictEqual(Object.keys(pkg.dependencies).sort(), ['sharp', 'undici'])
    || !/^id: vision\r?$/m.test(files.get('plugin.yaml')) || /^version: ([\d.]+)\r?$/m.exec(files.get('plugin.yaml'))?.[1] !== version
    || /^export const VERSION = '([\d.]+)';\r?$/m.exec(files.get('src/types.ts'))?.[1] !== version)
    throw Error('Linux plugin identity, version or dependency lock mismatch');

  // Pin complete reviewed metadata, including archive lengths, tree hashes,
  // Docker index, per-arch manifests, layer digests and file ranges.
  const images = json('vendor/sharp-linux.json'), decoders = json('vendor/ffmpeg-linux.json');
  if (sha(JSON.stringify(images)) !== '0a2cacaa6b0abe41ab9dd6c67c34c5c5d4536541409344d47b03b7f9deb66f15')
    throw Error('Review changed Linux sharp download manifest');
  if (sha(JSON.stringify(decoders)) !== '2471cb93a77096447adbfe304724751aeacbd0f6be2acce392f8050684d7e972')
    throw Error('Review changed Linux FFmpeg download manifest');
  for (const [name, asset] of Object.entries(images.assets)) {
    const item = lockedPackage(name);
    if (asset.version !== item.version || asset.url !== item.resolved || asset.integrity !== item.integrity)
      throw Error('Linux sharp asset differs from npm lock: ' + name);
  }
  for (const arch of ['x64', 'arm64']) {
    const release = decoders[arch];
    if (release.platform !== 'linux' || release.arch !== arch || release.repository !== 'mwader/static-ffmpeg'
      || release.recipe !== 'https://github.com/wader/static-ffmpeg/tree/' + release.tag)
      throw Error('Unexpected Linux decoder source: ' + arch);
    for (const libc of ['glibc', 'musl']) {
      for (const name of images.sets[arch + '-' + libc].packages.filter(n => n.startsWith('@img/sharp-'))) {
        const pkg = lockedPackage(name);
        if (pkg.version !== lockedPackage('sharp').optionalDependencies[name]
          || pkg.cpu?.[0] !== arch || pkg.libc?.[0] !== libc || pkg.os?.[0] !== 'linux')
          throw Error('Linux sharp platform mismatch: ' + name);
      }
    }
  }
}

export function linuxSources() {
  const sources = new Map();
  for (const path of sourcePaths) {
    const source = path === 'prepare-linux.mjs' ? 'scripts/' + path : path;
    sources.set(path, textFile(join(root, source)));
  }
  verifyMetadata(sources);
  return sources;
}
export function linuxMarker(arch, approved) {
  return {
    scope: 'linux-program-only', target: 'linux-' + arch, programReleaseApproved: approved,
    binaryReleaseApproved: false, reviewSha256: null, sourceBundleSha256: null,
    note: approved ? 'Linux program files only. No redistribution approval for FFmpeg, ffprobe, sharp or libvips.'
      : 'Local Linux program build only. Release checks have not been approved.',
  };
}

// Check an unpacked package against this trusted checkout. No downloads, cache,
// execution of package code or reliance on BUILD.json as a file allowlist.
export function requireLinuxRelease({ arch, out = join(root, 'dist/linux-' + arch, 'vision'), approved = true }) {
  const packages = linuxPackages(arch), sources = linuxSources();
  const hashes = {}, dependencies = new Map(packages.map(pkg => [pkg.name, new Map()]));
  let build;
  const pending = new Set([...sources.keys(), 'BUILD.json', 'RELEASE-STATUS.json']);
  function visit(directory, prefix) {
    if (!lstatSync(directory).isDirectory() || realpathSync(directory) !== resolve(directory)) throw Error('Linked Linux package path');
    const entries = readdirSync(directory, { withFileTypes: true });
    if (!entries.length) throw Error('Empty directory in Linux package: ' + prefix);
    for (const item of entries) {
      const name = prefix + item.name, path = join(directory, item.name);
      if (item.isSymbolicLink() || item.name.includes('\\')) throw Error('Unsafe Linux package path: ' + name);
      if (item.isDirectory()) {
        if (!['src', 'vendor', 'node_modules'].includes(name) && !/^node_modules\/(undici|detect-libc)(\/|$)/.test(name))
          throw Error('Unexpected Linux package directory: ' + name);
        visit(path, name + '/'); continue;
      }
      const data = textFile(path);
      if (!pending.delete(name)) {
        const match = /^node_modules\/(undici|detect-libc)\/(.+)$/.exec(name);
        if (!match) throw Error('Unexpected Linux package file: ' + name);
        dependencies.get(match[1]).set(match[2], data);
      } else if (name === 'BUILD.json') { build = JSON.parse(data); continue; }
      else if (name === 'RELEASE-STATUS.json') {
        if (!isDeepStrictEqual(JSON.parse(data), linuxMarker(arch, approved))) throw Error('Wrong Linux release scope or approval');
      } else if (!sources.get(name).equals(data)) throw Error('Linux package differs from source: ' + name);
      hashes[name] = sha(data);
    }
  }
  visit(resolve(out), '');
  if (pending.size) throw Error('Missing Linux package file: ' + [...pending][0]);
  for (const pkg of packages) {
    if (dependencyDigest(pkg, dependencies.get(pkg.name)) !== trees[pkg.name]) throw Error('Wrong Linux dependency tree: ' + pkg.name);
  }
  const version = JSON.parse(sources.get('package.json')).version;
  if (!/^v\d+\.\d+\.\d+$/.test(build?.node)
    || !isDeepStrictEqual(build, { version, node: build.node, platform: 'linux', arch, files: hashes }))
    throw Error('Linux BUILD.json does not match the actual package');
  return { version, arch, files: Object.keys(hashes).length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [target, option, ...extra] = process.argv.slice(2);
  const arch = /^--target=linux-(x64|arm64)$/.exec(target)?.[1];
  if (!arch || extra.length || (option !== undefined && !/^--package=.+/.test(option))) {
    console.error('Usage: node scripts/check-linux-release.mjs --target=linux-x64|linux-arm64 [--package=directory]');
    process.exitCode = 2;
  } else try {
    const result = requireLinuxRelease({ arch, out: option?.slice(10) });
    console.log('Verified Linux program only:', result.version, arch, result.files, 'files. No binary redistribution approval.');
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
