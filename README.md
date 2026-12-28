# Expert Prompt Optimizer（专家思维提示词优化器）

把模糊大白话按**单一专家思维包**改写为高密度、可溯源、带实证验收的提示词。仓库采用 **Core 核心引擎（`packages/core`）+ Orca 原生侧边栏插件（`packages/orca-plugin`）** 解耦架构，所有专家方法论均以数据目录 `experts/` 驱动，新增流派无需改代码。

---

## 环境要求

- **必选（运行 Core 引擎、单测与离线演示）**：Node.js `>= 20.6`、`pnpm >= 10`
- **可选（加载为桌面侧边栏插件）**：Orca Desktop `>= 1.4.274`（且 `orca` CLI 在 `PATH` 中）
- **可选（调用真实大模型）**：任意 OpenAI 兼容接口（如 OpenAI、OpenRouter、DeepSeek、Kimi、Qwen、API 聚合站，或本机 Ollama `http://127.0.0.1:11434/v1`）

---

## 快速开始（3 步，1 分钟跑通核心用例）

### 1. 安装依赖并构建

```bash
pnpm install
pnpm build
```

> 若本机未安装 Orca CLI，`pnpm build` 会自动跳过 `.orca/types` 刷新，但 Core 引擎与插件 Worker 仍可正常构建。

### 2. 免 API Key 跑通离线最小演示

无需配置任何密钥，即可端到端验证 `experts/` Schema 校验、单专家隔离拼接、Zod 严格输出防伪造校验与双流派结果对比：

```bash
pnpm demo
```

也可传入你自己的大白话测试：

```bash
pnpm demo "帮我重构一个老是内存泄漏的页面"
```

### 3. 接入真实大模型（可选）

复制配置模板为 `.env.local`（已被 `.gitignore` 忽略，不会被提交）：

```bash
# macOS / Linux
cp .env.example .env.local

# Windows PowerShell
Copy-Item .env.example .env.local
```

编辑 `.env.local`，填入你的 OpenAI 兼容端点、密钥与模型名：

```env
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_API_KEY=你的API_Key（本地Ollama可留空）
OPENAI_MODEL=gpt-6.2-sol
```

运行真实模型双专家对比验证（默认输入「帮我优化一下闪退」）：

```bash
pnpm verify:live
```

---

## 加载到 Orca 桌面端运行

前置要求：已安装 Orca（`>= 1.4.274`）并执行过 `pnpm install && pnpm build`。

### 方式一：本地开发模式加载（推荐，改代码可热重载）

1. 注册插件目录（首次运行会打印能力授权清单与 `<fingerprint>`）：
   ```bash
   orca plugin dev load ./packages/orca-plugin
   ```
2. 核对权限后，用上一步输出的 `<fingerprint>` 批准激活：
   ```bash
   orca plugin dev load ./packages/orca-plugin --approve <fingerprint>
   ```
3. 打开右侧栏面板（或在 Orca 命令面板执行 `Prompt Optimizer: Open Panel`）：
   ```bash
   orca plugin open local.expert-prompt-optimizer
   ```

### 方式二：直接安装自包含插件目录

构建完成后，`packages/orca-plugin/` 已是包含 `dist/worker.mjs` 与 `experts/` 的零外部依赖自包含插件目录，可直接安装：

```bash
orca plugin install ./packages/orca-plugin
# 按提示带上 --approve <fingerprint> 批准后：
orca plugin open local.expert-prompt-optimizer
```

### 在面板中配置模型与使用

1. 点击面板右上角齿轮切到 **「接口与模型」** 标签页，填入你的 `Base URL` 与 `API Key`（通过 Orca `secrets:own` 加密存入系统钥匙串，不落明文）。
2. 点击 **「保存 Key 并拉取模型」**，即可从平台 `/v1/models` 实时拉取可用模型并筛选选择（也支持手动输入模型 ID）。
3. 切回 **「单流派优化」**：选择流派 → 在常驻输入框输入需求 → 生成优化提示词 → 支持 **一键复制**、**发送到当前 Orca 对话（轻量二次确认防误发）** 或 **填入 CLI Agent 终端（默认不自动回车）**。

---

## 仓库结构与常用校验命令

```text
├── experts/                 # 单一事实源：_base_contract.md + 各专家独立目录（poteto / lijigang）
├── packages/
│   ├── core/                # @prompt-optimizer/core：Schema 校验、单专家拼接、OpenAI 兼容客户端
│   └── orca-plugin/         # Orca 原生插件（trusted-worker + ui: "components" Panel + Commands）
├── scripts/
│   ├── build-plugin.mjs     # 打包自包含 dist/worker.mjs 并同步 experts/
│   ├── demo.ts              # 零 Key 离线端到端最小演示（pnpm demo）
│   ├── verify-schema-break.ts # 破坏性校验演示（pnpm verify:schema-break）
│   └── verify-live.ts       # 真实模型双专家对比实测（pnpm verify:live）
└── .env.example             # 环境变量配置模板
```

| 命令 | 用途 |
| :--- | :--- |
| `pnpm build` | 构建 `packages/core` + 打包插件 `dist/worker.mjs` + 同步 `experts/` |
| `pnpm demo` | 零 API Key 离线跑通核心优化与双流派对比链路 |
| `pnpm typecheck` | `core` + `worker` + `orca-plugin` 全量严格 TypeScript 检查 |
| `pnpm test` | 运行 `vitest` 核心单测 + `orca plugin test`（Panel & Worker） |
| `pnpm validate:plugin` | 运行 `orca plugin validate` 与 `orca plugin check` |
| `pnpm verify:schema-break` | 在临时副本中破坏 `principles.json`，验证 Zod 精准拦截 |
| `pnpm verify:live` | 读取 `.env.local` 调用真实模型对比各专家流派输出 |

---

## 扩展新专家流派

1. 在 `experts/` 下新建文件夹（如 `experts/my_expert/`），放入 `profile.yaml`、`persona_prompt.md`、`principles.json`（参考现有 `experts/poteto/` 结构，且 `profile.yaml` 的 `id` 与 `principles.json` 的 `expert_id` 必须与目录名一致）。
2. 运行 `pnpm test:core` 校验 Schema，在 Orca 面板右上角点击刷新图标即可自动发现并切换。

## 常见问题

- **`orca` 命令不存在**：未安装 Orca 时仍可完整使用 `packages/core`、`pnpm demo`、`pnpm test:core` 与 `pnpm verify:live`。
- **拉取模型列表失败**：部分聚合站关闭了 `/v1/models`，插件会自动保留内置模型预设，也支持在「自定义模型 ID」输入框直接填写模型名。
- **原生 Chat 对话为什么不能只填草稿**：Orca 当前仅对 CLI 终端提供不回车写入（`terminal.sendText`）；原生 Chat 会话通过 `orca agent send` 直接提交，因此面板做了「发送到当前对话 → 确认发送到对话」两步防误发设计。

## 声明与许可证

- 本项目代码采用 [MIT License](./LICENSE) 开源协议。
- `experts/` 中整理的 `poteto`（Lauren Tan / `@poteto`）与 `lijigang`（李继刚 / `@lijigang`）方法论包均为基于公开资料的社区结构化归纳，非原作者官方出品，相关观点、署名与出处归原作者所有。
