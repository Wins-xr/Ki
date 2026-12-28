# Ki

**Ki** 是一个基于 **Pi** 开发改造的本地独立**破甲 Agent**。核心聚焦于轻量化编码代理内核、会话级契约提示词切换以及可扩展的外部插件/MCP/技能接口，配置、会话与扩展集中管理在项目目录内，不依赖内置第三方供应商模型目录。

## 核心特点

- **基于 Pi 深度精简**：移除了内置第三方供应商目录、冗余云适配与废弃模块，保留 7 个核心 `@ki/*` 包的 TypeScript monorepo（`schema → tui → codemode → mcp → ai → agent → coding-agent`）。
- **会话级契约提示词（破甲）**：通过 `prompt/` 管理 `Default.md`（默认）、`Generic/Generic.md`（通用）与 `<vendor>/<model>.md`（模型专用）；`/prompt` 可按会话手动切换，`/clear` 保留、`/new` 复位，改动按文件变更热生效；支持 `KI_PROMPT=0` 关闭或 `KI_PROMPT_DIR` 覆盖目录。
- **可扩展架构**：
  - **代码扩展（`extensions/`）**：按 `<name>/index.ts` 自动加载，默认提供 `codemode`（QuickJS-WASI 沙箱工具编排）、`tool-search`（BM25 延迟加载工具）和 `mcp`（读取 `extensions/mcp/servers.json`，仓库默认模板为空）。
  - **技能目录（`skills/`）**：支持按需放入本地技能并通过 `/skill` 调用（默认不随仓库提交个人技能）。
  - **命令行工具目录（`bin/`）**：启动器自动将 `bin/` 注入 `PATH`，内置 Windows 搜索工具 `rg.exe` / `fd.exe`（非 Windows 环境需系统安装 `ripgrep` / `fd`），也可自行放入额外 CLI 包装脚本。
- **模型与多模态协议**：所有供应商均通过 `models.json` 配置；内置 4 种对话协议（OpenAI 兼容、OpenAI Responses、Anthropic、Gemini）以及 `openai-images` / `openai-videos` 媒体协议。其余生图、生视频接口可在 `protocols.json` 中用 URL / 请求体模板与响应路径声明，无需改动源码。
- **完整终端会话能力**：支持树状分支（`/tree`、`/fork`、`/clone`）、上下文压缩（`/compact`）、`/clear`、JSONL 导出/导入、剪贴板或拖入图片输入（`Alt+V` / `Ctrl+V`），并按模型自动记忆思考等级。

## 快速开始

环境要求：**Node.js >= 22.19.0**。

```bash
# 1. 复制本地配置模板并填入环境变量引用或服务地址
cp models.example.json models.json
cp protocols.example.json protocols.json
cp extensions/mcp/servers.example.json extensions/mcp/servers.json

# 2. 构建（离线构建 7 个核心包）
npm run build

# 3. 启动
ki.cmd        # Windows
bin/ki        # POSIX shell
```

常用检查命令：

```bash
npm run check          # 全量类型检查
npm run test:features  # 启动器与契约解析测试
```

## 目录结构

| 路径 | 用途 |
|---|---|
| `source/` | 7 个 `@ki/*` 核心源码包 |
| `bin/` | `ki` 启动器、回归测试与 Windows 搜索工具（`rg.exe`、`fd.exe`） |
| `extensions/` | 自动加载的代码扩展（`codemode`、`mcp`、`tool-search`） |
| `prompt/` | 契约提示词（`Default.md`、`Generic/Generic.md`、`<vendor>/<model>.md`） |
| `models.example.json` | 供应商配置模板（本机复制为 `models.json`） |
| `protocols.example.json` | 声明式生图 / 视频协议模板（本机复制为 `protocols.json`） |
| `extensions/mcp/servers.example.json` | 空 MCP 配置模板（本机复制为 `extensions/mcp/servers.json`） |

配置根目录通过 `KI_CODING_AGENT_DIR` 指定，Ki 继承宿主系统的 `HOME`、`AppData`、`TEMP` 与 npm 配置。本机配置、凭据、个人技能、可选外部工具脚本及运行态文件（`models.json`、`protocols.json`、`extensions/mcp/servers.json`、`skills/`、`config/*.env`、`settings.json`、`sessions/`、`crashes.json`、`tmp/`、`cache/` 等）默认被 `.gitignore` 忽略。

## 常用命令

| 命令 | 作用 |
|---|---|
| `/` | 命令列表 |
| `/model [provider/model]` | 切换模型（`供应商 → Text/Image/Video/... → 模型`） |
| `/prompt` | 切换会话级契约提示词（`show\|contract\|status\|path\|dir\|reload\|edit`） |
| `/thinking <level>` | 设置思考等级（按模型记忆） |
| `/skill <name> [args]` | 调用技能 |
| `/extensions [list\|on <name…>\|off <name…>]` | 启停并重载扩展 |
| `/tree` / `/fork` / `/clone` | 会话树导航、分叉、复制 |
| `/compact` / `/clear` | 压缩或清空当前上下文（`/clear --new` 等价于新建会话） |
| `/session` / `/name` / `/export` / `/import` | 会话信息、重命名、导出、导入 |
| `/resume` / `/new` | 恢复或新建会话 |
| `/settings` / `/statusline` / `/hotkeys` / `/trust` / `/reload` / `/quit` | 设置、状态栏、快捷键、信任、重载、退出 |

## 声明式媒体协议（`protocols.json`）

参考 `protocols.example.json`：

- 占位符：`{{apiKey}}`、`{{model}}`、`{{prompt}}`、`{{size}}`、`{{duration}}`、`{{imageUrl}}`、`{{taskId}}`。
- 响应路径使用点分键，`[]` 遍历数组（如 `output.choices[].message.content[].image`）。
- 在 `models.json` 供应商上配置 `autoImageModels` / `autoVideoModels` 可按正则自动提升上游模型条目。

## 许可

基于 **Pi** 改造，`source/` 下 7 个包均为 **MIT** 许可，保留相关第三方开源声明（`THIRD_PARTY_NOTICES`）。
