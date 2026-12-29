/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
// Only the image dependencies. This check cannot authorize distribution of the
// Gyan decoder, its ZIP, or a local installation containing that decoder.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const attachment = 'vision-0.7.0-sharp-win32-x64-sources.zip';
const bundle = { size: 188109275, sha256: 'e1329bb3b6e9a779f9d32c992b79172772d9a0db17efb4cf062d88f31e2af55a' };
const binaries = {
  'libvips-42.dll': '06dab07cc386748513337a31672b1d5269fbc770a14ff403080575665bf0813f',
  'libvips-cpp-8.18.7.dll': '25001dbd05305a0a29119ab49933622c70b4a20ea12ef1d5d20ca40181db53bf',
  'sharp-win32-x64-0.35.5.node': '971048779f9c8598df14641dfc03c625885c93f473a788e65ca2deb50d0b083e',
};
async function regular(file) {
  const st = await lstat(file);
  if (!st.isFile() || st.nlink !== 1 || await realpath(file) !== resolve(file)) throw Error('Unexpected image material path');
  return st.size;
}
async function check(file, expected) {
  await regular(file);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  if (hash.digest('hex') !== expected) throw Error('Image material mismatch: ' + basename(file));
}

export async function checkWindowsImage(archive, directory) {
  if (basename(archive) !== attachment || await regular(archive) !== bundle.size) throw Error('Incorrect Windows source attachment');
  await check(archive, bundle.sha256);
  const json = async path => JSON.parse(await readFile(join(directory, path), 'utf8'));
  const base = 'node_modules/@img/sharp-win32-x64';
  const pkg = await json('package.json'), sharp = await json('node_modules/sharp/package.json'), native = await json(base + '/package.json');
  if (pkg.name !== 'whalelife-plugin-vision' || pkg.version !== '0.7.0' || pkg.dependencies.sharp !== '0.35.5' ||
    sharp.version !== '0.35.5' || native.name !== '@img/sharp-win32-x64' || native.version !== sharp.version ||
    (await json(base + '/versions.json')).vips !== '8.18.7') throw Error('Unreviewed Windows image dependencies');
  const lib = join(directory, base, 'lib');
  if ((await readdir(lib)).sort().join('\n') !== Object.keys(binaries).sort().join('\n'))
    throw Error('Unexpected Windows native components');
  for (const [name, expected] of Object.entries(binaries)) await check(join(lib, name), expected);
  for (const path of ['LICENSE', 'README.md']) await regular(join(directory, base, path));
  const notice = join(directory, 'vendor/WINDOWS-IMAGE-SOURCES.md');
  await regular(notice);
  const text = (await readFile(notice, 'utf8')).replaceAll('\r\n', '\n');
  if (!text.includes('/releases/download/v0.7.0/' + attachment) ||
    createHash('sha256').update(text).digest('hex') !== 'f25af9cf8c6371bd034ce27d8c380663478cd4730941aca658142a447e7ea107')
    throw Error('Windows image licenses, source link or replacement instructions changed');
  return { attachment, ...bundle, verifiedBinaries: Object.keys(binaries).length };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 4) throw Error('Usage: node scripts/check-windows-image.mjs <source-zip> <unpacked-vision>');
  console.log(JSON.stringify(await checkWindowsImage(resolve(process.argv[2]), resolve(process.argv[3]))));
}
