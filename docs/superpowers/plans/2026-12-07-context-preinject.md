# Context Preinject Implementation Plan

**Goal:** 交付可直接安装到 New API 的预注入插件，支持多套持久化编排、Chat Completions 和 Responses，并创建公开仓库与 PR。

**Architecture:** 一个同步 ES 模块，只有 `meta` 和 `ingress(ctx, req)` 两个导出。宿主管理编排实例、表单、作用域和持久化。插件只返回 JSON Patch。

**Tech Stack:** New API 插件 API v1（核对版本 `v1.0.0-rc.52`）、普通 JavaScript ES modules、Node 内置 `node:test`、GitHub Actions 官方镜像 CLI 验证。

**Spec:** [设计规格](../specs/2026-12-07-context-preinject-design.md)

## Global Constraints

- 先完成独立计划审查，后写生产实现；先写并运行失败测试，再实现对应行为。
- 仅初始 ingress；`ctx.channel` 存在就透传，保证协议转换前语义。
- 原数组逐条插入；不回写带媒体占位符的原消息对象。
- 不修改响应，不发网络请求，不新增服务、状态存储、内容去重、SHA 校验或自建表单。
- 多套编排使用多个宿主命名实例；每个外层分组/模型组合只启用一套，排除内部 `raw`。
- 新仓库公开；源码通过 PR 交付，不合并 PR。
- 测试和文档只覆盖真实支持边界；不声称已在用户生产容器安装。

## 文件职责

| 文件 | 职责 |
| --- | --- |
| `plugin.js` | 可直接上传的完整生产实现 |
| `package.json` | ES module、`npm test` / `node --test`，无依赖 |
| `test/plugin.test.js` | 原始输入与配置不可变、补丁实际效果、协议和缓存语义 |
| `fixtures/ingress.json` | 官方 CLI 可重放的各主要入口分支 |
| `.github/workflows/test.yml` | Node 验证及官方 Docker 镜像 plugin lint/test |
| `README.md` / `README.zh-CN.md` | 安装、编辑多套编排、作用域、持久化、请求示例、历史/缓存边界、维护命令 |
| `CHANGELOG.md` / `CHANGELOG.zh-CN.md` | 遵循官方格式的当前版本发布说明 |
| `LICENSE` | 原创实现采用 MIT |
| 本规格、本计划、`docs/review.md` | 决策、实施进度及独立审查记录 |

不增加生成器、打包器、类型构建、依赖锁文件或生产辅助模块。

## Task 1：独立计划审查

- [x] 两名子代理分别审宿主契约/持久化与协议/缓存语义；只审文档，不提前实现。
- [x] 两次审查均无阻塞问题；实施注意事项记入审查记录。
- [x] 审查确认后，将规格标为已审；再进入实现。

重点：真实 `ctx` 字段、补丁 `ops` 格式、媒体占位符、late ingress、两个历史引用字段、多实例重叠、SQLite 与 SQL_DSN 的区别。

## Task 2：测试先行与最小 ingress

**Files:** `package.json`、`test/plugin.test.js`、`fixtures/ingress.json`、`plugin.js`

- [x] 建立无依赖测试入口和最小测试夹具；导出函数最初只返回 `{action: "continue"}`。
- [x] 先验证 Chat 注入用例因“没有补丁”失败，再实现 messages 数组的逐条插入。
- [x] 为 Responses 数组与字符串增加失败用例，再实现各自输入分支。
- [x] 为历史续接与 late ingress 增加失败用例，再实现早期返回。
- [x] 每一轮只实现使行为成立的最小逻辑，最后整理命名与重复分支。

入口约定：

```js
ingress(
  { stage: "ingress", format: "openai", path: "/v1/chat/completions",
    config: { messages: [{ role: "user", content: "请解释推导" }] } },
  { body: { model: "example-model", messages: [
    { role: "system", content: "系统设定" },
    { role: "user", content: "本轮问题" }
  ] } }
)
```

期望补丁：

```json
{"action":"continue","effects":[{"type":"json.patch","ops":[
  {"op":"add","path":"/messages/1","value":{"role":"user","content":"请解释推导"}}
]}]}
```

算法：先识别确切路径/格式并排除 late/form/空配置；Responses 有非 null 历史引用时透传；字符串输入一次替换；数组找到连续 system/developer 前导的末尾，按编排顺序生成递增索引的 add 操作。缺省或不受支持的内容形态交给宿主继续处理。

配置：`messages` 是 `array<object>`，默认 `[]`、`maxItems: 512`；条目 `role` 有 `user/assistant` enum 与 `user` 默认值，`content` 是 textarea，两者 required；不导出 validateConfig。

## Task 3：有意义的回归覆盖

- [x] Chat 前导 system/developer 保留，非前导 system/developer 不搬移。
- [x] 实际补丁应用到包含真实 inline media 的原 body；图片、工具调用/返回、cache_control、流式选项和缓存键保持一致，hook 和配置输入均不改变。
- [x] Responses string 保留空格/换行/Unicode；array 保留 reasoning、function_call/output、assistant phase/id、媒体与 instructions。
- [x] `previous_response_id`、conversation 字符串/对象透传；两者 null 仍可注入；省略 input 透传，显式空数组接受编排。
- [x] 空编排、无关路径/格式、form 和 late ingress 透传。
- [x] 两套配置连续执行无共享状态，相同输入产生相同结果；客户端两轮各插入一次，原客户端历史没有追加预置块。
- [x] Node 同时重放 golden fixture，fixture 顶层为 `{cases: [...]}`，每项给出完整 `ctx.config`；不依赖 CLI 填默认值。

测试只用显式确定数据，不做随机/压力/耗时测试。补丁应用器只在测试文件内处理这份插件实际返回的 RFC 6902 插入和字符串替换；不加入生产代码。

## Task 4：原生元信息、文档与宿主验证入口

- [x] 元信息使用简短对等中英文说明，添加 Chat/Responses 两个纯文本 sample 以便后台试运行。
- [x] README 英文作 fallback，中文文件通过官方 translations front matter 注册；CHANGELOG 使用 `changelogVersion: 1`、plugin、version、locale。
- [x] 安装顺序：上传 JS → 新建请求处理实例 → 编辑 role/content 顺序 → 固定外层分组/模型 → 用后台试运行观察变化 → 保存启用。
- [x] 文档给出多实例分组表、FC 外层/raw 范围，以及重叠实例的实际块顺序。
- [x] 文档说明 JS 和实例配置都在主数据库：SQLite 默认 `/data/one-api.db` 保留 `/data` 卷；SQL_DSN 保留主数据库与其数据卷。提供现有 Docker 服务的挂载片段，不增加容器。
- [x] 文档给出 Chat/Responses curl 示例、服务端历史边界、稳定前缀缓存条件和升级方式。
- [x] CI 使用 Node 22 运行 `npm test`，再用 `calciumion/new-api:v1.0.0-rc.52` 运行以下宿主命令：

```sh
new-api plugin lint plugin.js
new-api plugin test plugin.js --fixture fixtures/ingress.json
```

Docker 镜像 ENTRYPOINT 已核实为 `/new-api`；CI 只启动临时检查进程，用户部署没有新增容器。若镜像标签确实不可用，先核实官方发布资产再调整验证来源，不把检查降级为永久跳过。

## Task 5：独立代码审查与修正

- [x] 第一轮两个子代理分别审插件/测试与文档/宿主契约，报告可定位的实际问题。
- [x] 每个行为问题先补失败回归，再做最小修正；纯文档问题直接修正。
- [x] 第二轮独立审查最新源码，复查修正及整体简洁性；删除无实际必要的逻辑。
- [x] `docs/review.md` 记录计划审查、代码轮次、修正、执行过的验证及未执行的生产实测。

## Task 6：公开 GitHub 仓库、PR 和交付包

- [x] 使用用户已创建的公开仓库 `Derstedt/Newapi-tavern`，保留 main 初始提交与原有 MIT LICENSE。
- [x] 将已审查的 JS、测试、fixture、双语说明和计划放在 `feat/context-preinject` 分支；实现提交后补充实际验证记录。
- [x] 创建面向 main 的 [PR #1](https://github.com/Derstedt/Newapi-tavern/pull/1)，说明需求、具体行为、持久化、多实例/Responses 边界、测试结果；保持未合并状态。
- [x] [CI](https://github.com/Derstedt/Newapi-tavern/actions/runs/47701877110) 实际通过 Node 20 项测试、官方宿主 lint 与 12 项 fixture。
- [x] 生成 `newapi-context-preinject-v1.0.1.plugin.js` 和 `newapi-context-preinject-v1.0.1.zip`；ZIP 包含完整源码、安装说明和审查记录，排除 .git 与临时文件。
- [x] 验证 ZIP 可解压且 JS 与 PR 源码一致；交付文件链接、公开仓库、PR 和源码下载备份链接。

## 完成标准

计划先审、实现可读、两协议行为验证、独立多轮代码审查、真实宿主 CLI 验证有结果、公开仓库与 PR 已创建、JS 与 ZIP 可下载。无法完成的外部运行步骤必须准确说明，不把计划写成已完成。
