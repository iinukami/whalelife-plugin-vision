/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
/*! Labels are generated from the frame index and timestamp, never media text. */
import type { OverlayOptions } from 'sharp';

// Minimal Linux images need not have system fonts or Fontconfig data.
// Five bits per row, rendered at 2x so that JPEG compression leaves the time legible.
const glyphs: Record<string, number[]> = {
  '0': [14, 17, 19, 21, 25, 17, 14], '1': [4, 12, 4, 4, 4, 4, 14],
  '2': [14, 17, 1, 2, 4, 8, 31], '3': [30, 1, 1, 14, 1, 1, 30],
  '4': [2, 6, 10, 18, 31, 2, 2], '5': [31, 16, 16, 30, 1, 1, 30],
  '6': [6, 8, 16, 30, 17, 17, 14], '7': [31, 1, 2, 4, 8, 8, 8],
  '8': [14, 17, 17, 14, 17, 17, 14], '9': [14, 17, 17, 15, 1, 2, 12],
  '|': [4, 4, 4, 4, 4, 4, 4], '.': [0, 0, 0, 0, 0, 6, 6], s: [0, 0, 15, 16, 14, 1, 30],
  i: [4, 0, 12, 4, 4, 4, 14], m: [0, 0, 26, 21, 21, 17, 17], a: [0, 0, 14, 1, 15, 17, 15],
  g: [0, 15, 17, 17, 15, 1, 14], e: [0, 0, 14, 17, 31, 16, 15],
};

export function frameLabel(text: string, width: number): OverlayOptions {
  if (process.platform !== 'linux') {
    return { input: Buffer.from(`<svg width="${width}" height="28"><rect width="100%" height="100%" fill="white"/><text x="8" y="20" font-size="16" fill="black">${text}</text></svg>`) };
  }
  const data = Buffer.alloc(width * 28 * 3, 255);
  for (let i = 0; i < text.length; i++) {
    const glyph = glyphs[text[i]];
    if (!glyph) continue;
    for (let y = 0; y < 7; y++) for (let x = 0; x < 5; x++) {
      if (!(glyph[y] & (16 >> x))) continue;
      const offset = ((7 + y * 2) * width + 8 + i * 12 + x * 2) * 3;
      data.fill(0, offset, offset + 6);
      data.fill(0, offset + width * 3, offset + width * 3 + 6);
    }
  }
  return { input: data, raw: { width, height: 28, channels: 3 } };
}
