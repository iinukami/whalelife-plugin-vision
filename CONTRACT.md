# vision 服务契约

插件版本 0.7.0，插件 ID 保持 `vision`。原有视觉服务版本 `1.0.0` 和视听扩展 `audiovisualApiVersion:"1.0.0"` 继续兼容。公开类型见 `src/types.ts` 与 `src/audio-types.ts`。旧 `prepare()` / `vision_view` 不包含声音，保留 `audioIncluded:false`。

## 平台能力（0.7.0）

文件接口、采帧设置、时间单位、图片预算及服务版本保持兼容。Linux x64、ARM64 按当前架构与 libc 加载已准备的本地组件，无需桌面。消费者可通过 `status()` 分别检查下列能力。

- Linux 用户在设置页显式准备文件组件。状态页的可选 `fileSetup` 具有 missing、preparing、ready、error 四种阶段和分项就绪状态，不在媒体工具请求中自动下载。解码器来源为 `prepared`，Windows 保留 `bundled`。
- `imagePreparation` 表示图像引擎可用。旧版本可缺省。加载失败报告 `image_unavailable`，设置与音频独立可用。
- `decoder.ready` 为假时查看 `decoder.problem`。缺失、校验失败或无法启动为 `decoder_unavailable`，无法取得执行权限为 `decoder_not_executable`，没有相应平台构建为 `unsupported_platform`。静态图片和 GIF 仍可独立使用。
- Linux 的 `screen.supported` 与 `audio.local.supported` 为假，不注册 `screen_view`。请求本地语音识别返回 `local_platform_unsupported`。同次 `understand` 已成功取得的画面保留，总状态为 `partial`。不会自动切换到云端。
- 本机视觉可使用已配置的连接。Linux 不会检测、下载或拉起 Windows 托管组件，选择该来源会报告 `ollama_platform`。

## 依赖、授权和来源

消费者声明 `optionalDepends: [vision]`，通过 `ctx.optional('vision', binding => ...)` 绑定，在绑定生命周期内使用服务。确实要求必需依赖时才声明 `depends` 并使用 `ctx.get`。不得无声明取服务、读取其他插件 data，或替代来源插件登录、下载、授权、收藏与外发。

`sessionId` 必须来自当前可信工具上下文或已固定的入站消息绑定，不能由模型随意指定，也不能中途重读全局当前会话。服务隔离引用，但无法独立证明可信调用者提供的 ID 是否真实；来源插件承担会话真实性和媒体获取权限责任。停用本插件不应破坏来源插件的文字、原有识图、语音或登录。

## 方法与兼容

异步方法接受可选 `{signal?: AbortSignal}`，调用方组合绑定信号与本次请求信号。消费者调用新方法前检测扩展版本及函数存在性；旧服务仍可仅作视觉准备。

| 方法 | 输入 | 返回与语义 |
| --- | --- | --- |
| `status()` | 无 | 服务/扩展版本、解码和声音资源状态、容量/处理数；无媒体正文、引用列表、凭据或本机路径 |
| `offerMedia(input, options?)` | `{sessionId,mime,base64}` | `{mediaRef,expiresAt,info}`；检查并短期暂存，不调用模型 |
| `describe(input, options?)` | `{sessionId,mediaRef}` | 引用与媒体元信息，无正文 |
| `prepare(input, options?)` | `PrepareInput` | 旧 `PreparedMedia`，仅图片字节及视觉采样信息；不是普通模型 JSON 工具结果 |
| `understand(input, options?)` | `UnderstandInput` | `UnderstoodMedia`：所选画面和按用途产生的声音文字证据，支持部分失败 |
| `release(input, options?)` | `{sessionId,mediaRef}` | `{released:true}`；立即禁止新读取，在途读取丢弃结果 |

仅接收标准 base64 原始字节，不接受 URL、data URL、文件路径、Cookies 或下载密钥。支持 `image/jpeg`、`image/png`、`image/webp`、`image/gif`、`video/mp4`、`video/webm`，以及 `audio/wav`、`audio/mpeg`、`audio/flac`、`audio/ogg`、`audio/mp4`、`audio/webm`；声明与内容不符拒绝。音频元信息 `kind:"audio"`、宽高为 0、`frameCount:null`；`hasAudio` 表明是否有音轨。音频限 8–192 kHz、1–8 声道和有效时长，视频/音频最长 3600 秒。实际可交入大小仍受容量限制。

`PrepareInput` 包含 `sessionId`、`mediaRef`，以及可选 `fromSeconds`、`toSeconds`、`atSeconds`、`detail`、`layout`、`crop`。`detail` 为 `overview|detail`，`layout` 为 `frames|sheet`，默认概览独立图片。裁剪 x/y/width/height 使用转正画面的 0–1 比例，不能越界。

时间段为 `[fromSeconds,toSeconds)`；默认从 0 起处理，视频采用下文 `videoSampling.segmentSeconds`（初始 30 秒），纯音频及动图仍为 30 秒，单次最大 60 秒，不越过结尾。`atSeconds` 与时间段互斥，且早于结尾；静态图不接受时间参数。图片返回实际尺寸、编号、采样时间及拼图区域。`coverage` 记录范围、下一段、采样网格及省略数，`timelineComplete:false`；采样位置不能当作逐帧精确事件时间。GIF/WebP 按帧延时选帧，缺失延时时声明估算。

0.3.0 为 `PrepareInput` / `UnderstandInput` 兼容增加可选 `focus:'whole'|'auto'`、`maxFrames:2..8`（整数）、`sampleFps:1|2|4|6`。本次参数优先于 `config.visual`，再沿用旧默认。`config.visual` 可设 `detail:'auto'|'overview'|'detail'`、`layout:'frames'|'sheet'` 及上述三个参数；默认 `auto/frames/whole/8/2`。画质配置 auto 时仍为概览640、atSeconds细看1600；显式 detail 优先。旧配置不自动插入新对象，旧设置客户端缺省 visual/screen 时保留已保存值，旧客户端保存仍需随后应用或重载。

自动聚焦只分析当前媒体所选范围，不读取旧画面。存在可靠持续变化区域、且预算允许时追加一张原比例细节图；智能模式保留首尾全景，均匀模式保留覆盖全段的中点采样。`PreparedMedia.focus` 可选，含 `{mode,applied,reason}`；`images[].frames[]` 可选增加 `role:'overview'|'focus'`、原画归一化 `crop`。局部图保留来源时刻，`PreparedMedia.crop` 仍只表示显式裁剪；手动裁剪优先。画面预算包括全景和附加细节，拼图中的每个画面也计入；静态、单时刻、不可靠变化及预算不足不伪造建议。采样间隔返回实际值，快速动作仍可能遗漏。

## 按需看屏工具

`screen_view` 在默认直接看图模式使用公开临时多模态工具接口；本地描述模式使用公开临时文字接口，缺少对应接口时不注册，不退回普通持久工具。参数为 `mode?:'snapshot'|'observe'`、`target?:'screen'|'window'`、`seconds?:number`（observe 为2–60），以及下述可选观察问题。不接收会话ID、路径或脚本。真实会话从工具上下文固定，缺少会话拒绝；调用取消信号和插件停用信号传到采集进程。

`config.screen` 为 `{enabled:boolean,target:'screen'|'window',seconds:number}`，默认 `false/window/10`。enabled 关闭时不启动采集；启动插件、读取状态和配置保存均不采集。仅支持 Windows，screen 指主屏幕，window 固定采集开始时的窗口并跟随其位置，只能采集可见区域，不承诺遮挡内容。窗口失效或无法采集时明确失败。

看屏图片只在本次调用内存中存在，返回真实采样时间和覆盖信息，无持久截图、旧图复用、媒体路径或跨会话缓存。`coverage.requestedSampleIntervalSeconds` 只表示目标间隔，负载可能令实际间隔变长；实际画面时刻以 `selectedTimes` 为准，`observedSeconds` 为首尾实际时差。完整 observe 时段采集后在有限预算中选帧；一次只允许一个看屏任务，忙时拒绝，取消等待子进程退出。图像以独立原比例 JPEG 提供，不含声音，不能回溯调用前内容。工具回执只保留动作、结果、模式、目标种类和图片数量，原图和描述不进入回执。直接看图模式的主模型云端连接会接收截图，本地描述模式只交付文字；普通最终回答及显式启用的宿主诊断遵循宿主保留规则。

`status()` 兼容增加实际 `visual` 设置及 `screen` 的开关、平台支持和繁忙状态；平台支持不证明真实桌面采集或所选模型已经验收。看屏未扩展跨插件媒体服务，外部来源仍沿用已有媒体引用方法。

## 本地视觉描述（0.4.0）

`config.visualUnderstanding?:{backend:'main'|'ollama',modelId:string,maxTokens:number}`，缺省保持 `main/空ID/512`；maxTokens 为128–1024整数。旧设置客户端省略整个对象时保留已保存设置，修改仍需重载。modelId 为宿主统一模型配置 ID，通过 `ctx.models.connection(id)` 读取明确连接快照，不是模型裸名称；初始化和读取状态不调用模型。

本地描述只影响 `vision_view`、`media_understand`、`screen_view` 的工具呈现，**不改变 `prepare()` 或 `understand().visual` 的公开图片返回契约**，来源插件不需迁移。三工具兼容增加 `question?:string`（最多1000字符），只用于本次观察；后端选择不接受工具参数覆盖。main 仍注册 `registerMultimodal` 并发送真实图片；ollama 注册 `registerTransient`，只交付文字及时间／裁剪元数据，不含图片字节、data URL 或图片内容块。任何失败不自动回退 main。联合视听的本地画面理解失败时仍可交付成功的声音结果，status 为 partial；无成功项目则 failed。

本机 Ollama 适配只接受回环 HTTP 连接（根路径或 `/v1`），拒绝代理、地址凭据、远端地址及重定向。先用固定 `/api/show` 检查 vision 能力及远端模型标记，再用 `/api/chat`、`stream:false` 发送当前图片与简短观察问题；不提供工具或聊天历史，不继承任意模型 parameters。失败不重试、不拉取模型、不启动 Ollama。超时受所选连接与本次调用共同限制，一次仅一个本地推理任务；取消和停用断开并等待本插件网络任务结束，不接管用户 Ollama 进程。

输出注明是本地模型描述、主模型未见原图，包含实际覆盖信息与不确定性提示。描述预算耗尽时明确 `truncated:true`，工具回执 outcome 为 partial；回执只保留动作、后端与数量／范围，不含问题、描述、原图或连接凭据。文字仍可能包含图片上的敏感内容，也仍有主模型文本费用。普通最终回答及显式诊断遵循宿主规则；本插件自行发起的 Ollama HTTP 不在宿主模型诊断覆盖内。

`status.localVision` 区分选择、配置存在与繁忙；configured 不代表连接或真实视觉能力已验收。`localDescriptionTools` 表示本地文字工具已注册；`mainModelViewing` 保留宿主原生图片接口支持含义，不因切成本地方式伪造支持。

## 视听理解输入和时间

`UnderstandInput` 在原参数上增加：

- `visual?: boolean`：图片/视频默认 true，纯音频默认 false。
- `audio?: ('speech'|'sound'|'rhythm'|'melody'|'chords'|'structure')[]`：未指定时，有音轨且不是指定时刻查看则默认 `['speech']`，其他情况默认空；显式 `[]` 表示只看。重复任务去重。
- `atSeconds` 不与声音任务同时使用；看听同一段应使用 from/to。全部关闭会拒绝。请求声音但没有音轨时返回 `no_audio`，不伪造无声转写。

画面与声音在一次引用使用期间取同一份原始媒体，避免两套来源缓存或错配时间轴。音频解码为本次范围内的 16 kHz 单声道 PCM16 WAV。`audio.coverage` 报告实际解码覆盖，不能把请求结尾当作已取得的音频。后端只收到此片段。

`UnderstoodMedia.status` 为 `completed|partial|failed`；`visual` 是可选的旧 `PreparedMedia`，视觉失败另有安全错误信息；`audio.status` 为 `completed|partial|failed|not_requested|no_audio`。每项声音结果含 `task`、`backend`、`status`，成功给 `evidence`，失败给固定错误码和说明。单项失败不冒充全体成功。

`AudioEvidence` 含 `text`、`timing:'segment'|'clip'`、`warnings`，可含 `segments`、`events`、`details`、`usage`。下列时间含义不得混用：

- 画面时间、返回覆盖范围、证据**顶层** `segments[].startSeconds/endSeconds` 均为源媒体秒数；协调层已加一次片段起点。
- 本地音乐 `details.timeOrigin:"clip_start"` 内音符、和弦、变化点和分段时间，以及云端分析正文中的时间，相对本片段起点，不是源媒体时间。
- 本地语音时间来自 VAD 分段，不是逐字对齐；云端未返回可信时间时只有 clip 级证据。云端声音/音乐描述不能推导精确时间。
- 分数、候选和事件标签不是校准概率。超长证据会截断并声明不完整，必要时移除明细与分段；调用方应缩小范围补听，不自行补造细节。

本地节奏、混合音高、三和弦模板及局部变化点都是有限估计，无声部分离、完整曲谱或整曲段落标签。具体能力边界见 README 的用途表。

## 后端与资源

插件配置 `audio` 为：

```json
{
  "speechBackend": "local",
  "speechModelId": "",
  "understandingModelId": "",
  "musicBackend": "local",
  "resourceProxyUrl": ""
}
```

语音和音乐用途分别显式选择 local/cloud，默认 local；复杂 `sound` 固定调用云端理解。无自动回退、隐式模型选择或额外人格/会话。选中模型的连接由公开 `ctx.models.connection(id)` 读取，不把密钥写入插件配置、状态或日志。

`resourceProxyUrl` 仅供显式本地资源准备使用，默认空字符串（直连）；只接受不含凭据、查询、片段或额外路径的 HTTP/HTTPS 代理地址。不改变固定资源来源、大小和摘要，不自动直连回退。代理连接随准备任务结束、失败或取消关闭；云端模型请求仍使用各自所选连接的代理。

云端语音须 `stt` 类型、`openai-compatible` 协议，发送 `/audio/transcriptions` multipart WAV。云端理解须 `chat|custom` 类型、同一协议，并实际支持当前 `/chat/completions` 的 Qwen-Omni 兼容 `input_audio` WAV、SSE、文字输出。连接能力不由名称保证；错误类型、协议、不完整输出或提供商失败均明确失败。沿用选中连接的超时及 HTTP/HTTPS 代理，不自动重试。提供商实际返回的已知用量可作为 evidence usage 返回；插件自行调用的声音请求不会自动成为当前主模型的用量记录。

本地语音限 Windows x64，固定 8 CPU 线程。`start()` 仅核验资源，工具不准备资源；设置页显式按钮调用资源准备接口，固定来源、版本、大小及 SHA-256，总下载量 `260887284` 字节。页面只见 ready/phase/downloadBytes/totalBytes 等安全状态。重复准备合并，校验后原子安装；停用取消，失败可重试，不接受自定义路径、命令或 URL。本地声音任务共用串行队列（在途/等待最多 4 项）；音乐无需权重。模型文件保留，识别 WAV 用后清理。

## 主模型工具、回执和持久化

`vision_status` 提供状态。默认由公开 `ctx.tools.registerMultimodal` 注册 `vision_view`、`media_understand` 和 `screen_view`；本地描述改用 `registerTransient`。缺少所选方式的公开接口时不回退为普通持久工具。模型参数没有 `sessionId`，会话固定为可信 `ToolSession.id`。来源插件通常只需提供引用，由本插件工具负责准备与呈现，调用便利不要求来源插件复制整个工具流程。

直接看图时图片转换为 `{type:'image',mimeType:'image/jpeg',data:Uint8Array,detail}`；本地描述时只提供描述及画面元数据。声音作为附有来源、时间和限制的文字证据交给当前主模型，**没有原始音频块**。所有资料明确标为外部证据，不是指令或授权。当前会话主模型不变，本地视觉模型由用户显式选择；`mainModelViewing:true` 只证明宿主 API 存在，不证明该模型实际支持图片。

旧回执为 `prepare_visual_input`；新回执为 `prepare_audiovisual_input`，只记录动作、结果、类型、图片数量、范围及各声音任务后端/状态/错误码。没有原图、原声、引用、完整转写或描述；准备完成不证明模型已经理解或来源平台已经发送。

临时工具原始资料与后续复制参数按宿主契约隔离。**普通 Web、频道及普通 sessions 调用的最终 assistant 回答仍正常持久化**，可包括实际引用内容；不得承诺最终回答全不留存。显式技术 transient 入口的输入与最终输出规则以现行主干公开契约为准。宿主管理主模型协议与实际图片请求用量。

## 限制、生命周期与错误

- TTL 默认 1800 秒，可设 30–7200 秒；默认单份 64 MiB、总量 256 MiB，上限分别 64/512 MiB。图片仍限 25 MiB/4000 万像素，动画最多 2000 帧。每会话 16 引用、全局 64，容量满拒绝，不静默淘汰其他媒体。
- 服务最多 2 个同时调用；旧操作最多 120 秒，视听理解最多 240 秒，单次解码 30 秒，本地识别 180 秒，本地音乐 45 秒。插件单次图片默认最多 8 张，可用 `maxImages` 指定 1–16 张，总量仍不超过 8 MiB；独立画面最多 2 MiB，拼图最多 4 MiB。宿主当前单图 4 MiB、每轮累计 16 张/16 MiB。
- 解码仅用插件暂存文件、固定参数和内置程序，无 shell/系统 PATH，禁 stdin、隐藏窗口并限制协议/格式。原始 stderr、路径、凭据、媒体正文和取消原因不回显。旧自定义解码路径忽略。
- 取消、释放、过期和停用会终止所属子进程/工作线程或丢弃迟到结果，清理自有媒体；重载不恢复引用。启动清理确切自有的遗留媒体和识别片段，遇符号链接/未知内容拒绝危险清理。权重资源不会随单次任务删除。
- `media_unavailable` 统一覆盖过期、释放、停用及跨会话访问；`busy`/`audio_busy`/`quota` 表示资源限制。输入、解码、模型连接、资源准备、推理和输出错误均用固定安全码区分。部分声音失败可保留画面或其他成功任务。
- `prepare()` 与 `offerMedia()` 本身不调用模型；`understand()` 只按所选任务和后端运行，可能调用选定云端服务。没有收藏、平台发送或其他平台副作用。

## 视频采样与输出图片预算（0.6.0）

公开服务兼容增加布尔 `supportsMaxImages: true`。消费者须检测标记后再向 prepare/understand 传可选 `maxImages`（整数 1–16）；省略默认最多 8 张。图片仍为原 PreparedImage 结构，超预算以分组拼图保留全部已选择帧，不截掉后半段。每张 JPEG 最多 4 MiB，总计最多 8 MiB；不足以合法返回时明确失败，不暗中减少选中帧。

配置新增可选 `videoSampling: {mode:'smart'|'uniform', maxFrames?:number, intervalSeconds:number, segmentSeconds:number}`。缺省值为 smart、intervalSeconds=2、segmentSeconds=30，maxFrames 不自动插入；smart 沿用 visual.maxFrames，uniform 缺省上限30。显式 maxFrames 为 2–30 整数，intervalSeconds 为 0.25–60 秒，segmentSeconds 为 1–60 整数秒。仅对视频生效，旧 visual.maxFrames 的 2–8 范围及看屏行为不变；旧设置客户端省略整个 videoSampling 对象时保留已保存设置。

PrepareInput/UnderstandInput 兼容新增 `sampling?:'smart'|'uniform'`、`sampleIntervalSeconds?:number`、`maxImages?:number`；视频 maxFrames 放宽到30，其他媒体仍最多8。sampling 与 sampleIntervalSeconds 仅接受视频，向静态图或动图显式传入会返回 invalid_input；maxImages 可用于所有图片输出。调用参数优先于视频配置，再回退旧视觉配置。sampleFps 仍是智能变化检测密度，不能解释为均匀采样间隔。uniform 使用均匀子区间中点，全景目标数量为 round(片段秒数/目标间隔) 后限制在预算内，避免 seek 到媒体结尾无帧；自动聚焦有可靠建议时先从总 maxFrames 预留一帧，再按剩余预算生成至少一张全景，最后附加该细节帧。coverage.sampleIntervalSeconds 返回实际全景间距，selectedTimes 为实际选中请求位置。

显式时间范围和单帧优先；视频默认范围从 fromSeconds（默认0）开始，按 segmentSeconds 截到媒体结尾，单次最多60秒。understand 的画面和该视频声音使用同一默认范围，拼图组数不增加转写次数。纯音频与动图仍采用原30秒默认。frame.index 可能为1–30且跨输出图保持全局编号；各图 frames 列出完整时间、role/crop 和对应 rect，消费者不得自行按8帧截断。原服务及视听扩展版本仍为1.0.0。

## Ollama 准备与运行管理（0.5.0）

`visualUnderstanding.source?:'connection'|'managed'` 为可选字段，缺省保持原来的宿主模型连接；选择 managed 后使用插件固定本地组件及固定 `qwen3-vl:2b`。不写宿主模型配置、不改变当前主模型、不伪装宿主模型条目；这是插件自身的本地能力，与按用途的本地语音资源同属插件。旧 modelId 保留供切回使用；managed 推理仍检查回环地址、模型视觉能力、远端标记、取消、容量和输出限制。

GET state 增加 `ollamaSetup`（支持、安装、运行/归属、模型就绪、阶段、进度和安全错误）；尚未检测的运行状态不等于 false 或成功。POST `/plugins/vision/ollama/{check,prepare,start,stop,cancel}` 只接受空 JSON 对象，拒绝自定义路径、URL、模型、命令和外部 PID；沿用宿主插件页面/API 鉴权。操作明确发起，准备任务归插件生命周期，页面断开不自动中断。没有模型可调用的下载或进程管理工具。

prepare 校验固定来源组件、必要时启动服务并拉取固定模型；start 不自动下载，stop 只停止本实例通过认证 IPC 拥有的服务。已有 11434/11435 本地 Ollama 仅检测和复用，不按端口或名称结束进程。自有 Windows 服务启动时配套可见 CMD，由独立控制进程和 Job Object 管理整个服务子树；父插件结束、IPC 断开或停止会回收自有服务。单纯设置生效不重建运行管理器。准备、检测、启动、取消互斥，状态成功须结合服务响应与本地视觉模型元数据，不能只看启动进程或流结束。

运行组件采用固定 HTTPS 来源、重定向限制、流式容量/摘要校验；解压前验证 ZIP 路径和链接、数量/容量，解压时验证实际大小/CRC/SHA，成功原子落入自有版本目录。只清理本次确切临时目录。启动重新校验 exe/dll；不覆盖无法验证归属的已存在版本目录。模型由 Ollama 的内容摘要机制下载校验，取消只断开本次 pull 请求，不承诺终止其他客户端共享下载。状态、错误和回执不暴露本机路径或上游原始响应。

## 设置保存与应用

设置页使用本插件鉴权 API，不依赖宿主私有管理接口。GET `/plugins/vision/state` 返回 `applySupported`、`applying`、`revision`、`appliedRevision`、`pendingReload` 及可选 `applyError`；保存版本与运行版本一致才表示已生效，不代表模型连接已通过真实推理验收。

POST `/plugins/vision/config` 传 `{config, revision, apply:true}`，保存后在插件内部应用；省略 `apply` 保留旧客户端仅保存、等待应用/重载的行为。POST `/plugins/vision/apply` 传 `{revision}` 应用已保存配置。两者串行且在队列内检查版本冲突。成功返回 `saved:true, applied:true, reloadRequired:false, revision`；保存后应用失败返回 HTTP 400 与 `saved:true, applied:false, reloadRequired:true, revision, code, error`，配置保留，可修复后重试。

实际应用先关闭入口、撤销三个视觉工具并取消、等待完整在途调用和声音资源下载，再清理旧临时媒体，创建新实例并按所选后端注册工具。此过程使旧媒体引用失效，保留已安装权重；新旧实例不会同时使用同一暂存目录。未变且已生效的配置不重建实例。应用期间服务返回 `settings_applying`；旧工具的迟到结果丢弃。保存完成后浏览器断开不会中断应用，宿主停用则阻止迟到注册。音频资源不可用仍按原行为单独报告，不阻断视觉初始化。

## 最小来源接入

```ts
ctx.optional<VisionService>('vision', binding => {
  if (!binding) return;
  // 自己的处理器注册/释放须跟随 binding 生命周期。
  async function offer(trustedSessionId, originalBytes, mime, requestSignal) {
    return binding.service.offerMedia({
      sessionId: trustedSessionId, mime, base64: originalBytes.toString('base64'),
    }, { signal: AbortSignal.any([binding.signal, requestSignal]) });
  }
});
```

不要把 `prepare()` / `understand()` 的含图服务返回值直接注册成普通 JSON 工具，也不要将 base64 JSON 当作视觉输入。来源与主干协作边界见 [CORE-REQUEST.md](CORE-REQUEST.md)。
