/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { mkdirSync, existsSync, lstatSync, realpathSync, rmSync, cpSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { copyLinuxDependencies } from './linux-dependencies.mjs';
import { prepareRuntime, runtimeFor, nativeTarget } from './prepare-runtime.mjs';
import { requireRelease } from './check-release.mjs';
import { linuxSources, linuxMarker, requireLinuxRelease } from './check-linux-release.mjs';
const buildArgs = process.argv.slice(2);
const targetArg = buildArgs.find(arg => arg.startsWith('--target='));
const releaseBuild = buildArgs.includes('--release');
if (buildArgs.length !== Number(!!targetArg) + Number(releaseBuild))
  throw Error('Usage: node scripts/build.mjs [--target=linux-x64|linux-arm64|win32-x64] [--release]');
const target = targetArg?.slice(9) ?? nativeTarget;
const linux = target === 'linux-x64' || target === 'linux-arm64';
const release = linux ? null : runtimeFor(target);
const { platform, arch } = release ?? { platform: 'linux', arch: target.slice(6) };
if (releaseBuild && (linux ? !targetArg : !!targetArg))
  throw Error('Release usage: Windows --release, Linux --release --target=linux-x64|linux-arm64');
// Validate source materials before any download, removal or replacement of dist.
const sources = linux ? linuxSources() : null;
const approval = releaseBuild && !linux ? await requireRelease({ checkBuild: false }) : null;
const decoderRoot = linux ? null : await prepareRuntime(target);
const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const dist = targetArg ? join(root, 'dist', target) : join(root, 'dist'), out = join(dist, 'vision');
mkdirSync(dist, { recursive: true });
if (lstatSync(dist).isSymbolicLink() || resolve(realpathSync(dist)) !== dist) throw Error('Unsafe build root');
if (existsSync(out)) {
  if (dirname(resolve(out)) !== dist || lstatSync(out).isSymbolicLink() || resolve(realpathSync(out)) !== out || existsSync(join(out, 'data')))
    throw Error('Refusing to replace an unsafe build or user data');
  rmSync(out, { recursive: true });
}
mkdirSync(out);
if (linux) {
  for (const [name, bytes] of sources) {
    const path = join(out, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, bytes, { flag: 'wx' });
  }
  await copyLinuxDependencies(out, arch);
} else {
  for (const file of ['src', 'vendor', 'index.ts', 'plugin.yaml', 'package.json', 'package-lock.json', 'README.md', 'CONTRACT.md', 'CORE-REQUEST.md', 'LICENSE', 'LICENSE-ADDITIONAL', 'NOTICE.md', 'THIRD_PARTY_NOTICES.md'])
    cpSync(join(root, file), join(out, file), { recursive: true });
  const runtime = join(out, 'runtime/ffmpeg', target);
  mkdirSync(runtime, { recursive: true });
  for (const name of Object.keys(release.files)) cpSync(join(decoderRoot, name), join(runtime, name));
  const npm = process.env.npm_execpath || join(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
  const result = spawnSync(process.execPath, [npm, 'ls', '--omit=dev', '--all', '--parseable'], { cwd: root, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw Error('Cannot resolve production dependencies');
  for (const entry of result.stdout.trim().split(/\r?\n/).slice(1)) {
    const rel = relative(root, entry);
    if (!rel.startsWith('node_modules') || rel.split(/[\\/]/).includes('..') || lstatSync(entry).isSymbolicLink()) throw Error('Unsafe dependency path');
    cpSync(entry, join(out, rel), { recursive: true });
  }
}
writeFileSync(join(out, 'RELEASE-STATUS.json'), JSON.stringify(linux ? linuxMarker(arch, releaseBuild) : {
  binaryReleaseApproved: !!approval, reviewSha256: approval?.reviewSha256 ?? null,
  sourceBundleSha256: approval?.sourceBundleSha256 ?? null,
  note: approval ? 'Offline material checks passed; verify source download availability before upload.' : 'Local build only. Run npm run build:release before binary distribution.'
}, null, 2) + '\n');
const files = {};
function visit(directory) {
  for (const item of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, item.name);
    if (item.isSymbolicLink()) throw Error('Build contains a symbolic link');
    if (item.isDirectory()) visit(path);
    else files[relative(out, path).replaceAll('\\', '/')] = createHash('sha256').update(readFileSync(path)).digest('hex');
  }
}
visit(out);
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
writeFileSync(join(out, 'BUILD.json'), JSON.stringify({ version: pkg.version, node: process.version, platform, arch, files }, null, 2) + '\n');
if (linux) {
  try { requireLinuxRelease({ arch, out, approved: releaseBuild }); }
  catch (error) {
    // Never leave a positive status in a failed release directory.
    if (releaseBuild) writeFileSync(join(out, 'RELEASE-STATUS.json'), JSON.stringify(linuxMarker(arch, false), null, 2) + '\n');
    throw error;
  }
} else if (releaseBuild) await requireRelease();
console.log(`Built ${Object.keys(files).length} files in ${relative(root, out)} (${platform}/${arch})`);
if (!releaseBuild) console.log('Local build only: binary release materials have not been approved.');
