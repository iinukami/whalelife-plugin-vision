# 视觉插件开发约束

- 只修改本插件及测试、文档。宿主契约以同级 `../whalelife/architecture/STATUS.md`、`PLUGINS.md`、根 `AGENTS.md` 为准。
- 原生视觉输入归主干通用契约；禁止导入 core 内部实现、伪造多模态 API 或把 base64 字符串冒充模型视觉输入。
- 默认由当前主模型直接看图；用户可明确选择本机 Ollama 视觉模型先生成临时文字描述，三个视觉工具统一遵循该选择，失败不自动切回主模型或云端。不迁移 QQ 原有识图，不读取其他插件私有文件。模型连接沿用主干公开配置接口。
- 测试使用合成媒体、模拟模型和项目内隔离目录，先登记清理再初始化资源；不用真实账号、桌面、摄像头、对话或记忆。
- 遵守同级主干 `architecture/RELEASING.md`。开发完成后审查完整 staged diff、明确文件列表暂存并本地提交；禁止 `git add .`，不自行 push、建远端标签或 Release。
- 保留许可与第三方声明。构建只打包本插件发行白名单，不包含 data、日志、临时媒体或测试残留。

## Git 提交标题

每条新提交都用 `类型: 中文摘要` 或 `类型(范围): 中文摘要`，例如 `docs(vision): 补充本地模型配置说明`。用半角括号和冒号，冒号后留一个空格。

按[主仓提交标题规范](https://github.com/iinukami/whalelife/blob/main/architecture/RELEASING.md#提交标题)选择小写前缀。功能用 `feat`，修复用 `fix`，性能优化用 `perf`，重构用 `refactor`，文档用 `docs`，测试用 `test`，持续集成用 `ci`，构建用 `build`，日常维护用 `chore`。提交前核对标题，不重写历史。
