# Custom Role Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在每套预注入编排中单独设置一个自定义角色，并让消息下拉框中的「自定义」统一引用它。

**Architecture:** 继续使用 New API 原生 `configSchema` 表单和实例数据库存储。消息保存 `role: "custom"` 占位，early ingress 在生成补丁前将它解析为当前实例的 `custom_role`；原有请求保持逐条插入。

**Tech Stack:** 单文件 JavaScript ES module、New API 插件 API v1、Node 22 测试、官方 New API `v1.0.0-rc.52` CLI。

**Spec:** [本文件的需求与决策](#需求与决策)，沿用 [基础插件设计](../specs/2026-12-07-context-preinject-design.md) 中的入口、持久化和请求处理约定。

## Global Constraints

- 插件 key 保持 `context_preinject`，版本升级为 `1.1.0`。
- 不增加运行依赖、服务、存储、请求状态或配置迁移逻辑。
- 配置默认值与字段校验由宿主 schema 负责。
- 仅修改新增预注入消息的 role，不替换正文，不改动客户端历史或缓存字段。
- Chat Completions、Responses 字符串和数组均使用同一套占位解析。

## 需求与决策

1. 在「预注入对话」上方增加单行字段「自定义角色」，保存为 `custom_role`，默认 `system`，`minLength: 1`。
2. 消息身份枚举为 `user`、`assistant`、`custom`。原生 `enumTitles` 把第三项显示为中文「自定义」和英文「Custom」。
3. 每个实例有自己的 `custom_role`。同一实例中所有 `custom` 条目读取同一值，正文和条目顺序保持原样。
4. 实际请求只包含解析后的 role。管理员填写渠道与上游支持的角色名称，例如 `system` 或 `developer`。
5. 旧实例仍使用原来的 user/assistant 消息。改变未被引用的 `custom_role` 不改变请求内容；改变正在使用的角色会改变对应消息及缓存前缀。
6. 宿主在保存/试运行时补默认值，升级本身不迁移旧实例。旧实例没有 `custom` 条目，运行时无需读取新增字段。
7. 多实例各自在当时连续的 system/developer 前导后插入；自定义角色可以影响后续实例的插入位置。文档按这一规则说明，不再把重叠结果概括为恒定的 B、A 顺序。

## Task 1: 表单、解析与测试

**Files:** 修改 `plugin.js`、`package.json`、`test/plugin.test.js`、`fixtures/ingress.json`。

**Interfaces:** 输入为 `ingress(ctx, req)`，其中 `ctx.config` 包含 `custom_role: string` 和 `messages: Array<{role, content}>`；输出继续使用 `json.patch` effects。

- [x] 独立子代理审查字段 schema、旧实例默认值、请求语义；根据实际宿主合约修正计划。
- [x] 添加失败行为测试，覆盖三个请求形态、多条占位共享一个角色、实例隔离、重复请求不改配置，以及没有占位时配置变更不影响输出。

核心测试使用冻结后的配置与请求，并比较整个请求：

```js
const messages = [
  { role: "custom", content: "第一条" },
  { role: "user", content: "示例问题" },
  { role: "custom", content: "第二条" },
];
const ctx = freeze({
  ...context("openai", messages),
  config: { custom_role: "developer", messages },
});
const body = freeze({ messages: [{ role: "user", content: "当前问题" }] });
assert.deepEqual(apply(body, ingress(ctx, { body })), {
  messages: [
    { role: "developer", content: "第一条" },
    { role: "user", content: "示例问题" },
    { role: "developer", content: "第二条" },
    { role: "user", content: "当前问题" },
  ],
});
```

- [x] 运行 `npm test`，确认新测试因输出仍为 `custom` 而失败。
- [x] 在 root schema 的 `messages` 前添加字段，在角色枚举中添加标题；仅添加一次消息解析：

```js
custom_role: {
  type: "string",
  title: { en: "Custom role", zh: "自定义角色" },
  description: {
    en: "Shared by messages whose role is Custom",
    zh: "供身份选择「自定义」的消息统一使用",
  },
  default: "system",
  minLength: 1,
},
```

```js
const messages = ctx.config.messages.map(message =>
  message.role === "custom" ? { ...message, role: ctx.config.custom_role } : message
);
```

数组补丁从 `messages` 生成；Responses 字符串使用 `[...messages, {role: "user", content: items}]`。

- [x] 添加三个独立固定预期 fixture，分别重放 Chat、Responses 数组和字符串中的自定义角色。
- [x] 运行 `node --check plugin.js` 和 `npm test`，检查已有媒体、缓存与续链测试仍通过。

## Task 2: 文档、审查与交付

**Files:** 修改 `README.md`、`README.zh-CN.md`、`CHANGELOG.md`、`CHANGELOG.zh-CN.md`、`docs/review.md`，同步基础设计中的配置和多实例顺序说明。

**Interfaces:** 可安装产物仍为 `plugin.js`，源码 ZIP 使用现有目录结构。

- [x] 更新双语安装步骤，说明「请求处理 → 编辑实例 → 设置 → 自定义角色」，及在消息「身份」选择「自定义」的绑定方式。
- [x] 增加共享角色的配置与实际请求示例，说明旧实例保留和角色变更对前缀的影响。
- [x] 更新双语版本说明及审查记录，完成独立代码和交付审查。
- [x] 通过 GitHub 连接器提交 feature 分支并创建 PR，运行现有 CI：Node 22 行为测试、官方镜像 `plugin lint`、`plugin test`。
- [x] 按用户已有 main 更新授权合并通过检查的 PR，提供版本化 JS、完整源码 ZIP、PR 和 CI 链接。

## Self-review

需求覆盖到原生字段、共享占位、双协议、旧配置、多实例及缓存语义；不增加额外协议、动态选项或正文模板。生产改动限于 schema 与一次纯消息映射。
