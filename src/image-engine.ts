/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { createRequire } from 'node:module';
import type sharp from 'sharp';
import { fail } from './types.ts';

// sharp's native binding is selected by CPU and libc. A damaged install must
// leave audio, settings and status accessible, without leaking loader paths.
let engine: typeof sharp | undefined;
try {
  const native: typeof sharp = createRequire(import.meta.url)('sharp');
  if (typeof native === 'function' && native.versions.vips) engine = native;
} catch { /* Report the unavailable feature through status and the image API. */ }
export const imageAvailable = !!engine;
export function imageEngine(): typeof sharp {
  if (!engine) fail('image_unavailable', '图片组件无法加载，请检查安装包架构与系统运行库。声音仍可独立处理。');
  return engine;
}
