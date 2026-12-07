# Context Preinject 设计规格

日期：2026-12-07  
状态：两名子代理独立审查通过，进入实施  
目标仓库：`Derstedt/Newapi-tavern`，公开，由用户创建

## 目标

向 New API 协议转换前的请求插入管理员编排的对话，支持 `user`、`assistant` 和实例共用的自定义角色。插件直接在现有 New API 安装，使用宿主编辑器和持久化；支持多套配置、Chat Completions、Responses，以及与已有 FC 插件共同使用。

## 架构决定

生产实现只有根目录 `plugin.js`，导出 `meta` 与同步 `ingress(ctx, req)`。它读取本次实例的配置，返回宿主支持的 JSON Patch。没有运行时依赖、构建步骤、网络调用、文件读写或额外服务。

以 New API `v1.0.0-rc.52` 的 `pluginkit/v1.md`、`v1.d.ts` 和实际宿主源码为契约。官方文档已从 `docs/plugin-api/` 迁到 `pluginkit/`。独立仓库遵循单文件模块、元信息、双语使用说明、版本变更说明、fixture 与宿主 CLI 验证流程；不引入官方市场索引或 SHA 校验。

## 配置与多套编排

`meta.key = "context_preinject"`，当前版本 `1.1.0`。`configSchema` 包含单行文本 `custom_role`（默认 `system`、最少 1 字符）和 `messages` 数组（默认 `[]`、最多 512 条，对应宿主补丁操作上限）。每条对象只含 `role` 和 `content`：`role` 为 `user` / `assistant` / `custom` 下拉框，默认 `user`，第三项显示「自定义」；`content` 为多行文本。对象要求两字段存在，文本按输入保存，不裁剪或自动改写。

`custom` 是配置占位。每次 ingress 只对新注入消息做一次纯映射，将它替换为本实例的 `custom_role`，正文不参与替换。旧实例只有 user/assistant，不需要迁移；宿主在保存或试运行时为缺省字段补默认值。具体增量计划见 [自定义角色](../plans/2026-12-07-custom-role.md)。

宿主原生表单提供添加、删除、上移、下移。每套编排就是同一插件的一个命名实例；实例的启停、分组、模型范围、顺序由 New API 管理。无需在插件内再建一套 profiles、数据库或编辑器。

示例：`academic` 分组选择“学术讨论”，`writing` 分组选择“写作润色”；各自令牌固定到对应分组。同一模型可在两个分组下使用不同编排。也可在相同范围保存多个实例，仅启用其中一个。

同一请求匹配多个启用实例时，宿主会逐个执行，全部注入。每个实例在当时连续的 system/developer 前导之后插入；前一个实例注入的自定义角色可能成为后一个实例看到的前导部分。最终位置取决于实际角色顺序。文档要求选用互斥范围或只启用一套，不添加隐式选择或去重状态。

## 入口与注入位置

只处理以下路径和格式的组合：

| 路径 | `ctx.format` | 内容字段 |
| --- | --- | --- |
| `/v1/chat/completions` | `openai` | `messages` 数组 |
| `/v1/responses` | `openai_responses` | `input` 字符串或数组 |

`ctx.channel` 存在表示 late ingress，直接继续；form 请求、其他路径或格式、空配置、没有受支持内容字段的请求也继续。配置由宿主 schema 检查和补默认值，插件不重复实现配置验证。

数组请求在最前连续的 `system` / `developer` 项目之后插入配置块。后段的 system/developer、原消息顺序和所有字段保持原样。使用逐条 `add /messages/N` 或 `add /input/N`，索引递增，不替换原数组。

这是实际媒体契约的要求：宿主给 JS 的内联媒体是 `[media:N]` 占位符，而补丁作用于真实原请求；将读取到的整个数组写回会错误携带占位符。插件的数组补丁只含新配置的纯文本消息。

Responses 字符串使用一个 `replace /input`，内容为配置块加 `{role: "user", content: 原字符串}`。保持原字符串所有空白和 Unicode。显式空数组允许只插入编排；缺省 `input` 透传。

## Responses 历史

当 `previous_response_id != null` 或 `conversation != null` 时，整个请求透传。两字段缺省或为 `null` 时正常注入。

由插件处理的新链首轮携带编排；其后的 `previous_response_id` 请求从服务端历史继承，不再追加编排。已有链不补种、不热替换，修改编排或选择另一套时需要创建新链。

`conversation` 请求始终透传，包含“先建立空 conversation，再发送第一条 Response”的情况。这类会话如需预置内容，应在创建 conversation 时设置。此版本不自动管理 Conversations API 的历史。

## 客户端历史、缓存与 FC

插件只有入口钩子，不改响应。普通客户端保存自己的原消息与模型回复，下次请求不会自动包含插件额外插入的块。它也不产生第二次请求。

同样的原请求和编排得到同样的补丁结果。保留原有 `cache_control`、`prompt_cache_key`、`prompt_cache_retention`、工具、流式参数和其他字段，不写时间戳、随机值、实例名、版本或内容指纹。首次启用、修改或切换编排会改变前缀；稳定的相同前缀为上游缓存复用保留条件，不承诺缓存必然命中。

与 FC 配合时，实例 `global=false`，只绑定固定外层分组，例如 `academic` 或 `default`，不绑定渠道，也不使用 `auto` 分组的延迟选择。FC 内部令牌固定使用 `raw` 分组，该分组不在实例范围内。模型过滤写客户端调用的名称，例如 `model-fc`；模型列表留空表示该外层分组所有模型。

## 持久化与 Docker 更新

上传 JS 存入 New API 主数据库的 `TaskPlugin.Source`；命名实例存在主数据库 options 的 `request_plugin_setting.instances`。插件沿用这套持久化，不另写容器文件。

默认 SQLite 在官方 Docker 镜像内为 `/data/one-api.db`，复用现有 `/data` 挂载即可保留 JS 和全部编排。使用 `SQL_DSN` 的 MySQL/PostgreSQL 时，数据保存在该主数据库；保持现有数据库及其数据卷。官方当前 Compose 使用 PostgreSQL，不能把所有部署的持久化都描述成 `/data`。

安装说明只展示已有服务的挂载片段，不要求另建容器。更新 New API 镜像时沿用数据库/数据卷；升级本插件保持同一个 key 并提高版本号，原实例配置继续使用。

## 验收与交付

用 Node 内置测试验证实际返回补丁作用到真实请求后的结果，包括多模态原文、工具历史、前导位置、Responses 字符串和数组、服务端历史分支、无共享状态、稳定前缀及两轮客户端历史。

提供宿主 golden fixture，并在官方 `new-api plugin lint` / `plugin test --fixture` 验证元信息及真实 JS 引擎兼容性。当前本地环境没有 Docker/New API 可执行文件，使用公开仓库 GitHub Actions 的官方镜像完成这项检查；最终记录实际运行结果，不能把 Node 测试称为宿主实测。

独立子代理先审计划，再审代码；修正实际发现，记录审查范围和剩余限制。交付公开仓库的 PR、直接安装的 JS、完整源码 ZIP，以及中英文部署/使用说明。用户随后授权合并到 main，更新经审查与 CI 验证后合并。

## 依据

- [New API 插件契约](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/pluginkit/v1.md#request-processing-part)
- [New API 类型定义](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/pluginkit/v1.d.ts)
- [实例配置与作用域](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/setting/request_plugin_setting/config.go)
- [实例保存](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/controller/request_plugin.go)
- [插件源码保存](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/model/task_plugin.go)
- [默认 Docker 部署](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/docker-compose.yml)
- [Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create)
- [会话历史](https://developers.openai.com/api/docs/guides/conversation-state)
- [提示词缓存](https://developers.openai.com/api/docs/guides/prompt-caching)
