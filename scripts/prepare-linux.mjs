/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
// Installed at the root of the Linux program package. A cross-target invocation
// writes verified files only; it never executes code for the other CPU.
import { existsSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const root = existsSync(join(import.meta.dirname, 'plugin.yaml')) ? import.meta.dirname : resolve(import.meta.dirname, '..');
const { filePlan, nativePlan, preparePart } = await import(pathToFileURL(join(root, 'src/linux-files.ts')).href);
const args = process.argv.slice(2);
let offline, plan;
if (args[0] === '--offline') {
  args.shift();
  if (!args[0] || args[0].startsWith('--')) throw Error('Missing local cache directory');
  offline = realpathSync(args.shift());
}
if (args.length === 2) plan = filePlan(args[0], args[1]);
else if (!args.length) plan = nativePlan();
if (!plan) throw Error('Usage: node prepare-linux.mjs [--offline CACHE] [x64|arm64 glibc|musl]');
const signal = AbortSignal.timeout(15 * 60_000);
for (const part of ['images', 'decoder']) {
  try { await preparePart(plan, part, { signal, offline }); }
  catch { throw Error('Failed to prepare ' + part + '. Check storage permissions and ' +
    (offline ? 'the original cache archives.' : 'access to npm and Docker Hub, or use --offline CACHE.')); }
  console.log('Verified', part, plan.arch, plan.family);
}
