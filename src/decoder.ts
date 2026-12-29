/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import { constants } from 'node:fs';
import { access, lstat, open, realpath } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import windows from '../vendor/ffmpeg.json' with { type: 'json' };
import linux from '../vendor/ffmpeg-linux.json' with { type: 'json' };
import { fail } from './types.ts';
import { nativePlan } from './linux-files.ts';
import { runProcess } from './process.ts';

export type DecoderPaths = { ffmpegPath: string; ffprobePath: string };
const target = process.platform + '-' + process.arch;
const release = target === 'win32-x64' ? windows : target === 'linux-x64' ? linux.x64
  : target === 'linux-arm64' ? linux.arm64 : undefined;
export const bundledRoot = nativePlan()?.decoderRoot ?? fileURLToPath(new URL('../runtime/ffmpeg/' + target + '/', import.meta.url));
export const decoderNames = process.platform === 'win32' ? ['ffmpeg.exe', 'ffprobe.exe'] : ['ffmpeg', 'ffprobe'];

async function verify(file: string, expected: { bytes: number; sha256: string }, signal: AbortSignal) {
  const stat = await lstat(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size !== expected.bytes) throw Error('Invalid runtime file');
  const handle = await open(file, constants.O_RDONLY | (process.platform === 'linux' ? constants.O_NOFOLLOW : 0));
  try {
    const current = await handle.stat();
    if (stat.dev !== current.dev || stat.ino !== current.ino || current.nlink !== 1) throw Error('Changed runtime file');
    const hash = createHash('sha256');
    for await (const data of handle.createReadStream({ signal, autoClose: false })) hash.update(data);
    if (hash.digest('hex') !== expected.sha256) throw Error('Invalid runtime checksum');
    signal.throwIfAborted();
    if (process.platform === 'linux') {
      // Store inventories carry bytes, not Unix modes. Change only a verified
      // regular file through the original descriptor. Never elevate to set-ID.
      if (current.mode & 0o6000) throw Error('Invalid runtime mode');
      try {
        if (!(current.mode & 0o100) && current.uid === process.getuid?.())
          await handle.chmod((current.mode & 0o644) | 0o100);
        await access(file, constants.X_OK);
      } catch { fail('decoder_not_executable', '解码器无法执行，请检查插件目录的执行权限及挂载选项。'); }
    }
  } finally { await handle.close(); }
}

/** Paths are internal to this package; never use PATH or saved user decoder paths. */
export class BundledDecoder {
  root: string;
  ready = false;
  problem: 'decoder_unavailable' | 'unsupported_platform' | 'decoder_not_executable' | null = 'decoder_unavailable';
  constructor(root = bundledRoot) { this.root = resolve(root); }
  async start(signal: AbortSignal) {
    this.ready = false;
    if (!release) { this.problem = 'unsupported_platform'; return; }
    try {
      signal.throwIfAborted();
      const dir = await lstat(this.root);
      if (!dir.isDirectory() || dir.isSymbolicLink() || resolve(await realpath(this.root)) !== this.root) throw Error('Invalid runtime directory');
      const files: Record<string, { bytes: number; sha256: string }> = release.files;
      for (const name of decoderNames) await verify(join(this.root, name), files[name], signal);
      for (const name of decoderNames) {
        const output = await runProcess(join(this.root, name), ['-version'], signal, 32 * 1024, 5000);
        const version = name.replace(/\.exe$/, '') + ' version ' + release.version + (release.platform === 'linux' ? ' ' : '-' + release.variant);
        if (!output.toString('utf8').startsWith(version)) throw Error('Invalid runtime version');
      }
      this.problem = null; this.ready = true;
    } catch (error) {
      signal.throwIfAborted();
      this.problem = (error as { code?: string })?.code === 'decoder_not_executable' ? 'decoder_not_executable' : 'decoder_unavailable';
    }
  }
  paths(): DecoderPaths {
    if (this.problem === 'decoder_not_executable') fail(this.problem, '解码器无法执行，请检查插件目录的执行权限及挂载选项。');
    if (!this.ready && release?.platform === 'linux') fail('decoder_unavailable', '请在视听设置中一键准备 Linux 文件处理组件。');
    if (!this.ready) fail('decoder_unavailable', this.problem === 'unsupported_platform' ? '此安装包的视频组件不支持当前系统，请使用对应系统的插件安装包。' : '内置视频组件缺失、损坏或无法启动，请重新安装完整视听插件。');
    return { ffmpegPath: join(this.root, decoderNames[0]), ffprobePath: join(this.root, decoderNames[1]) };
  }
  status() { return { ready: this.ready, source: release?.platform === 'linux' ? 'prepared' : 'bundled', version: release?.version ?? null, problem: this.problem }; }
}
