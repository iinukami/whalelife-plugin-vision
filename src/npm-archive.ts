/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { gunzipSync } from 'node:zlib';

// All locked npm tarballs use plain USTAR regular files below package/.
// Reject extensions and links outright instead of delegating path handling to
// a platform-specific tar. The SHA-512 check runs before inflation.
export function unpackFiles(data: Buffer) {
  const tar = gunzipSync(data, { maxOutputLength: 48 * 1024 * 1024 });
  const files = new Map<string, Buffer>(), seen = new Set<string>();
  let offset = 0;
  while (offset + 512 <= tar.length && tar[offset]) {
    const header = tar.subarray(offset, offset + 512);
    const field = (start: number, size: number) => header.toString('latin1', start, start + size).split('\0')[0];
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
