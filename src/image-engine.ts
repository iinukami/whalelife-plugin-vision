/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { createRequire } from 'node:module';
import type sharp from 'sharp';
import { join } from 'node:path';
import { nativePlan, validImages } from './linux-files.ts';
import { fail } from './types.ts';

// sharp's native binding is selected by CPU and libc. A damaged install must
// leave audio, settings and status accessible, without leaking loader paths.
let engine: typeof sharp | undefined;
export let imageAvailable = false;
function load(source: string) {
  try {
    const native: typeof sharp = createRequire(import.meta.url)(source);
    if (typeof native === 'function' && native.versions.vips) engine = native;
  } catch { /* Report unavailability without disclosing native loader paths. */ }
  imageAvailable = !!engine;
}
if (process.platform !== 'linux') load('sharp');
export async function initImages(signal: AbortSignal) {
  const plan = nativePlan();
  if (!plan || engine) return;
  if (await validImages(plan, signal)) {
    signal.throwIfAborted();
    load(join(plan.imageRoot, 'node_modules/sharp'));
  }
}
export function imageEngine(): typeof sharp {
  if (!engine && process.platform === 'linux') fail('image_unavailable', '请在视听设置中一键准备 Linux 文件处理组件。');
  if (!engine) fail('image_unavailable', '图片组件无法加载，请检查安装包架构与系统运行库。声音仍可独立处理。');
  return engine;
}
