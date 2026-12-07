---
locale: zh-CN
---
# Context Preinject

[English](README.md)

在 New API 后台编排一组有序的对话，消息身份可选择 `user`、`assistant` 或统一配置的自定义角色，再由插件在协议转换前插入下游发来的 Chat Completions 或 Responses 请求。

完整插件就是 [plugin.js](plugin.js)。直接安装到现有 New API，编辑器、多套命名配置、请求范围和数据库存储均使用宿主已有功能。

| 项目 | 值 |
| --- | --- |
| 插件 key | `context_preinject` |
| 版本 | `1.1.0` |
| 作者 | Derstedt |
| 宿主契约 | New API `v1.0.0-rc.52`，插件 API v1 |
| 请求钩子 | 协议转换前的早期 `ingress` |
| 支持接口 | `/v1/chat/completions`、`/v1/responses` |

## 安装与编辑

1. 在 GitHub 打开 [plugin.js](plugin.js)，用 **Download raw file** 下载，或从源码 ZIP 取出该文件。
2. 用 New API 超级管理员账号登录，进入**插件**（`/task-plugins`），选择**上传插件**并上传 JS 文件。安装时由 New API 检查模块。
3. 打开左侧**管理员 → 请求处理**（`/request-processing`），点击**添加**，选择**上下文预注入（Context Preinject）**，给实例起名，例如“学术讨论”。已有实例点击行末的铅笔按钮编辑。
4. 选择需要使用这套编排的固定分组，关闭**全部请求 / 全局**。若只想用于组内部分模型，再填写模型范围；模型列表留空表示该分组的所有模型。
5. 在**设置**中填写单独的**自定义角色**字段，例如 `system` 或 `developer`。在下方**预注入对话**中添加条目，身份选择 `user`、`assistant` 或**自定义**，编辑正文，再用上下移动按钮调整顺序。空格、换行等内容按输入保留。
6. 在编辑器中用 Chat Completions 或 Responses 示例试运行，确认结果后保存并启用实例。
7. 调用时使用固定到上述分组的 New API 令牌。原有渠道需要在该分组提供所调用的模型。

JS 只安装一次。每增加一套编排，就新增一个实例。每个实例最多 512 条消息；列表为空时不注入。配置检查和默认值由 New API 处理。

以下是配置实际保存的数据结构。平时通过原生表单编辑即可：

```json
{
  "custom_role": "system",
  "messages": [
    { "role": "user", "content": "请先说明假设，再逐步推导结论。" },
    { "role": "assistant", "content": "我会列出假设，展开推导，并检查结果。" }
  ]
}
```

插件不注册模型或渠道，客户端继续调用 New API 中已经配置好的模型。

### 自定义角色

**自定义角色**是每个实例单独保存的一个文本字段，位于**预注入对话**上方，新建实例默认 `system`。每条消息的**身份**下拉框都使用同一个**自定义**选项；选中后，该消息在组装请求时读取上方字段的值。

例如保存以下编排：

```json
{
  "custom_role": "developer",
  "messages": [
    { "role": "custom", "content": "先说明假设。" },
    { "role": "user", "content": "推导能量守恒。" },
    { "role": "custom", "content": "最后检查量纲。" }
  ]
}
```

实际注入的三条消息身份依次是 `developer`、`user`、`developer`。把上方字段改成 `system` 并保存，两条选择**自定义**的消息就统一使用 `system`。其他实例有各自的设置。

`custom` 是配置中保存的占位值；正文中的文字和占位符样式不会被替换。填写渠道与上游支持的角色名，插件按原值写入请求的 `role`。Chat Completions 和 Responses 均使用这一规则。

## 多套命名编排

一个 New API 请求处理实例就是一套独立保存的编排。实例名称、启停状态、分组和模型范围决定这套消息在哪里生效。

| 实例 | 令牌固定分组 | 模型范围 | 注入内容 |
| --- | --- | --- | --- |
| 学术讨论 | `academic` | 留空：组内全部模型 | 假设与推导规范 |
| 写作润色 | `writing` | 留空：组内全部模型 | 编辑要求与示例 |
| FC 写作润色 | `fc-writing` | `example-model-fc` | 用于该别名的写作要求 |

同一个模型可以通过不同分组使用不同编排。为这些分组配置原有的渠道和模型访问权限，再把调用令牌固定到目标分组。也可以为同一个分组、同一个模型保存多套实例，平时只启用需要的那一套。

模型范围匹配客户端调用的名称，并去掉 New API 的 `@` 修饰符。它使用准确名称，不支持通配符。使用 FC 时应填写 `example-model-fc` 这样的客户端别名。

使用互不重叠的分组/模型范围，或者每次只启用一套备选。New API 会执行所有匹配且启用的实例，每个实例都在当时连续的 `system` / `developer` 前导消息之后插入。前一个实例注入的自定义角色若为 `system` 或 `developer`，也可能成为后一个实例看到的前导部分。因此，重叠实例的最终位置由实际消息顺序决定。

## 请求如何组装

### Chat Completions

对 `/v1/chat/completions`，插件在 `messages` 最前连续的 `system` / `developer` 消息之后插入整组编排。

例如，原请求消息是：

```json
[
  { "role": "system", "content": "你是一个有帮助的助手。" },
  { "role": "user", "content": "解释能量守恒。" }
]
```

组装后是：

```json
[
  { "role": "system", "content": "你是一个有帮助的助手。" },
  { "role": "user", "content": "请先说明假设，再逐步推导结论。" },
  { "role": "assistant", "content": "我会列出假设，展开推导，并检查结果。" },
  { "role": "user", "content": "解释能量守恒。" }
]
```

出现在后段的 system/developer 消息保留原位置。插件逐条向原数组插入新消息，原有消息、工具调用、工具返回及媒体内容均保留。

### Responses

对 `/v1/responses`，支持两种输入形式：

| 输入 | 处理方式 |
| --- | --- |
| 字符串 | 编排块之后接一条 user 消息，正文为原字符串 |
| 数组 | 在最前连续的 system/developer 消息之后插入 |
| 空数组 | 使用编排块 |
| 缺省 input 或其他类型 | 不注入，继续处理 |

插件保留 `instructions` 及原输入条目，包括 reasoning、函数调用与返回、assistant 元数据和媒体。调用 Responses 时，渠道与上游本身需要支持该接口。

请求的 `previous_response_id` 或 `conversation` 只要有一个不是 `null`，就直接透传。字段缺省或值为 `null` 时可以注入。

通过插件开启的新 Response 链在首轮收到编排，之后的 `previous_response_id` 请求从上游保存的历史中继承这段内容。修改编排或切换配置时应开启新链；插件不改写已有的服务端历史。

所有引用 `conversation` 的请求都透传，包括刚创建空 conversation 后发出的第一条 Response。使用该工作流时，在 Conversations API 中预置会话内容。

### 生效边界

插件只处理上述路径与格式组合的早期 ingress，其他协议、表单请求和 late ingress 均透传。绑定渠道的实例，以及经过 `auto` 路由选组后才匹配到的实例，执行时间已经太晚；本插件应使用固定令牌分组。

插件不修改响应，也不向客户端保存的历史添加聊天消息。常规客户端下一轮仍发送自己的历史，插件再给该次请求插入编排。Responses 服务端历史按上面的续接规则处理。

## 与 FC 网关一起使用

把请求处理实例限定在外层请求的固定分组：

| 设置 | 值 |
| --- | --- |
| 实例范围 | 选择固定外层分组，例如 `default` 或 `academic` |
| 全局 / 全部请求 | 关闭 |
| 渠道绑定 | 不绑定 |
| FC 内部令牌分组 | `raw` |
| 本插件实例分组 | 不包含 `raw` |
| 可选模型范围 | 客户端别名，例如 `example-model-fc` |

外层请求先得到编排，FC 网关的内部请求使用 `raw`。该分组不匹配本插件实例，所以原有编排会继续转发，不再插入第二次。

[newapi-fc-gateway v2.1.1](https://github.com/Derstedt/newapi-fc-gateway) 提供 Chat Completions。安装 Context Preinject 不会给该 FC 插件新增 Responses 路由；Responses 请求应走本来就支持 Responses 的渠道。

## 持久化与 Docker 更新

New API 把上传的 JS 保存到主数据库的 `TaskPlugin.Source`，把命名实例保存到同一数据库的 `request_plugin_setting.instances` 设置中。编辑后保存实例，就使用了宿主已有的持久化。

### SQLite

官方 Docker 镜像的工作目录是 `/data`，默认 SQLite 数据库为 `/data/one-api.db`。替换或更新 New API 容器时保留现有 `/data` 挂载，就保留了插件及编排。

下面只是现有服务的挂载片段，`./data` 为示例；使用实际存放当前数据库的挂载源：

```yaml
services:
  new-api:
    volumes:
      - ./data:/data
```

若设置了 `SQLITE_PATH`，则保留该配置指向的数据位置。

### MySQL / PostgreSQL

使用 `SQL_DSN` 时，上传的插件及全部编排都保存在对应主数据库。更新 New API 时保留现有数据库及其数据卷。当前官方 Compose 示例使用 PostgreSQL，并为它设置独立数据库卷；不能仅把 `/data` 当作该部署的数据库存储。

备份原本就保存 New API 设置的主数据库即可。插件没有另一个需要维护的配置目录。

## 缓存与输入 Token

相同请求内容与编排会产生相同的注入内容。插件不裁剪正文，不进行模板替换，也不附加时间戳、随机值、版本或实例名称。`cache_control`、`prompt_cache_key` 和 `prompt_cache_retention` 不由本插件修改。

稳定且相同的前缀保留了上游提示词缓存复用的一个必要条件。是否命中还取决于供应商、模型、最小可缓存长度、保留时间及请求前缀的其他内容。首次启用插件、编辑正文、修改正在使用的自定义角色或切换编排会改变相应的输入；没有消息选择**自定义**时，仅修改该字段不会改变请求内容。

预注入消息属于实际输入上下文，会按渠道原有计费规则增加输入 Token。供应商缓存折扣按它返回的用量计算。

## 调用示例

使用现有 New API 地址，以及固定到已配置分组的令牌。把 `YOUR_NEW_API_TOKEN` 和 `example-model` 替换为实际值。

```sh
curl https://new-api.example.com/v1/chat/completions \
  -H 'Authorization: Bearer YOUR_NEW_API_TOKEN' \
  -H 'Content-Type: application/json' \
  -d '{"model":"example-model","messages":[{"role":"user","content":"解释能量守恒。"}]}'
```

```sh
curl https://new-api.example.com/v1/responses \
  -H 'Authorization: Bearer YOUR_NEW_API_TOKEN' \
  -H 'Content-Type: application/json' \
  -d '{"model":"example-model","input":"解释能量守恒。"}'
```

## 升级与维护

上传保持 `context_preinject` key 的后续版本，再通过 New API 的版本管理激活新版。命名实例仍引用同一个 key。编辑实例并保存后，新请求使用新配置；变更 Responses 注入内容时应开启新链。

从 1.0.x 升级到 1.1.0 后，原有 `user` / `assistant` 对话继续使用，不需要重新创建实例。旧实例首次打开时新增角色字段可能为空；使用**自定义**身份前，在该字段填写需要的角色并保存即可。保存时留空使用宿主补入的默认值 `system`。

需要停用某套编排时关闭该实例。保留已保存的实例，之后仍可编辑或再次启用。

源码是普通 JavaScript，没有运行依赖或构建步骤。使用 Node 22 运行本地行为测试：

```sh
npm test
```

用与 CI 相同的官方宿主版本检查：

```sh
docker run --rm -v "$PWD:/workspace:ro" -w /workspace \
  calciumion/new-api:v1.0.0-rc.52 plugin lint plugin.js

docker run --rm -v "$PWD:/workspace:ro" -w /workspace \
  calciumion/new-api:v1.0.0-rc.52 \
  plugin test plugin.js --fixture fixtures/ingress.json
```

这些命令启动临时开发检查进程。安装仍使用正在运行的 New API 服务。Node 测试与宿主 lint/fixture 的执行结果显示在 PR 检查中；这些检查不会在你的生产实例中安装插件。

## 契约依据

- [New API 请求处理 API](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/pluginkit/v1.md#request-processing-part)
- [原生配置表单与校验](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/pluginkit/v1.md#instance-config)
- [插件源码持久化](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/model/task_plugin.go)与[实例持久化](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/controller/request_plugin.go)
- [Docker 镜像](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/Dockerfile)与 [Compose 示例](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/docker-compose.yml)
- [Responses 会话历史](https://developers.openai.com/api/docs/guides/conversation-state)与[提示词缓存](https://developers.openai.com/api/docs/guides/prompt-caching)

## 许可证

[MIT](LICENSE)，版权所有 2026 Elian Derstedt。
