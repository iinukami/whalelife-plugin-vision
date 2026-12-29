# Linux 文件处理组件

## 初次准备

安装对应架构的程序包后，进入视听理解设置，点击“一键准备文件处理组件”。当前进度和图像、解码器两项状态会分别更新。准备完成后立即可用，不需要保存设置、重载插件、安装 Docker 或启动模型。首次在线准备从 npm 官方仓库和 Docker Hub 获取约 132–136 MiB 的文件。建议准备时至少预留 600 MiB 可写空间。此操作不发送媒体内容。

仅在主动点击或运行下面的命令时下载。启动插件、读取设置和 AI 调用都不会自动下载。已准备并校验通过的部分会跳过。失败时可重试，已有能力独立保留。准备期间请避免切换插件或应用新配置，停用当前插件实例会取消进行中的下载。

需要 Node.js 24.22.1 或更新版本、可写且允许执行文件的插件数据目录。x64 与 ARM64 各使用一份程序包，准备时识别 glibc 或 musl。未移植 Windows 桌面看屏、SenseVoice 本地转写与托管 Ollama。使用已有模型连接需另行配置，文件处理组件本身不需要模型。

## 命令行与断网安装

在目标 Linux 的已安装插件目录下，以运行宿主的同一用户执行 `node prepare-linux.mjs`。在命令行准备前停用插件，完成后启用插件。图像组件与解码器只写入本插件的 `data/file-runtime/`，升级时保留。迁移到新架构或切换 libc 后重新准备即可。

需要离线部署时，可在联网机器的干净程序包副本中指定目标，例如 `node prepare-linux.mjs arm64 musl`。此操作下载并校验目标文件，不运行目标平台的程序。只将本次产生的 `data/file-runtime/` 内容带到自己的目标机器，保留其余数据，避免覆盖已有配置。不要把已准备的文件作为公开安装包发布。

已有上游原始归档时可用 `node prepare-linux.mjs --offline /path/to/cache`。断网模式只读指定目录，缺件或摘要错误时停止，不会尝试联网。跨架构准备可以在命令最后追加 `x64 glibc`、`x64 musl`、`arm64 glibc` 或 `arm64 musl`。每套缓存由以下原始文件组成。

- [sharp-linux.json](sharp-linux.json) 中对应的 `sets` 条目列出六个 npm 包。取各自 `assets` 原始 URL 的末段作为文件名，原样保存发布的 tgz。
- [ffmpeg-linux.json](ffmpeg-linux.json) 固定 Docker Hub 镜像 `mwader/static-ffmpeg:9.1-1` 的多架构索引、平台清单和原始压缩层。按架构将对应的原始 layer 保存为 `ffmpeg-9.1-1-x64.tar.gz` 或 `ffmpeg-9.1-1-arm64.tar.gz`。必须保留原始压缩字节，重新压缩或 docker save 的整包无法通过核验。

若提示无法执行，检查文件所属用户、执行权限与 noexec 挂载，使用允许执行插件组件的目录。组件只会为已核对大小和摘要、归当前用户所有的单链接普通文件补所有者执行位。不要批量修改系统权限。检出损坏的旧目录时，成功校验的新副本会替换它，旧内容留在同一目录下的 `.damaged-*` 内，供管理员核查。

## 来源与许可

- [sharp 0.35.5](https://github.com/lovell/sharp/tree/v0.35.5) 的主体许可为 Apache-2.0。原生模块按 CPU 与 libc 选择。[sharp-libvips 1.3.4](https://github.com/lovell/sharp-libvips/tree/v1.3.4) 包含 libvips 8.18.7 及多项独立许可的依赖。libvips 包为 LGPL-3.0-or-later，详见[原始依赖声明](https://github.com/lovell/sharp-libvips/blob/v1.3.4/THIRD-PARTY-NOTICES.md) 和下载后各包的 README、LICENSE、versions.json。插件只从 registry.npmjs.org 取得锁定归档，核对长度、SHA-512 和展开后整个图像组件目录的 SHA-256。不会运行 npm 安装脚本。
- [FFmpeg 9.1](https://ffmpeg.org/download.html) 与 ffprobe 取自 [Mattias Wadman 的构建配方 9.1-1](https://github.com/wader/static-ffmpeg/tree/9.1-1) 对应的 [Docker Hub 镜像](https://hub.docker.com/r/mwader/static-ffmpeg)。这是第三方构建，启用 GPL、version3 和静态链接，没有启用 nonfree。参考 [GPL v3](https://www.gnu.org/licenses/gpl-3.0.html) 和 [FFmpeg 许可与分发说明](https://ffmpeg.org/legal.html)。只对固定公开仓库请求临时匿名下载授权，使用不可变摘要获取原始层。校验压缩层与展开层的长度和 SHA-256，只按固定偏移写出两个程序，再独立验证大小、摘要与启动版本。不会运行镜像或执行其中的安装脚本。
- 这是终端用户直接从上游取用组件的流程。插件 Linux 发行包只分发本插件程序、许可、清单、undici 和 detect-libc 的纯 JavaScript 文件。它不附带上述图像和音视频原生程序，不主张上游的构建配方已代替二进制转分发所需的全部对应源码。请勿将组件缓存、已准备的数据目录或完整镜像层附加到公开发布中。
