---
locale: zh-CN
---
# Tavern Preset Processor

[English](README.md) · [交互设计](docs/ui-v2.1-plan.md) · [审查记录](docs/ui-v2.1-review.md)

New API 的酒馆式预设后处理插件。支持**相对注入、嵌入、深度注入**，可整体处理预设或逐条独立定位，也可导入整份原生 JSON 和 SillyTavern 静态提示词预设。

部署文件只有 [plugin.js](plugin.js)，无需运行依赖、构建、额外服务或另一个数据库。

| 项目 | 值 |
| --- | --- |
| 插件 key / 版本 | `context_preinject` / `2.1.0` |
| 宿主契约 | New API `v1.0.0-rc.52`，插件 API v1 |
| 执行位置 | 协议转换前的早期 `ingress` |
| 接口 | `/v1/chat/completions`、`/v1/responses` |

## v2.1：先用可视化编辑器，再保存完整配置

首次使用建议先阅读 [编辑器使用指南](docs/editor-guide.zh-CN.md)。侧栏文件导入、按有效模式隐藏选项、三种正文格式演示及实际请求预览，都在配套的 **离线可视化编辑器**。它不是对宿主原生侧栏的改造；原生兼容表单仍受同级条件显示的限制。

从成功的 Actions 运行下载 `newapi-tavern-v2.1-editor` 产物，或运行 `npm run build:editor`，然后打开生成的 `tools/editor.html`。只需 Node 22 构建，不需要 npm install；生成文件可离线使用。HTML 不提交重复内联代码，由 CI 发布为保存 30 天的下载产物。

在编辑器中选择模式、位置与正文，核对右侧结果，然后生成完整配置包。在 New API 上传并激活新 `plugin.js`，把实例的“编辑方式”改成“可视化编辑器完整配置”，粘贴并保存。此模式只显示包输入，不叠加原来底层参数。编辑器不直接修改生产服务器。

纯正文嵌入不再显示角色；角色标签 / JSON 文本解释清楚它们不是 API 身份。统一角色开启后隐藏各条角色，自定义名称与分隔符按需展开。混合独立模式按实际启用的操作显示选项，不只看全局 mode。

旧实例不迁移，继续使用原先配置；旧运行时默认 labels 不变，新建可视化草稿默认 plain。完整包保存当前有效设置，页面里隐藏的临时草稿不作为运行参数导出；刷新前请下载备份。

[本次设计与边界](docs/ui-v2.1-plan.md) · [审查与测试记录](docs/ui-v2.1-review.md) · [完整配置包示例](examples/editor-config.json)

## 安装与升级

在 New API「插件」上传 `plugin.js`，激活 2.1.0。在「管理员 → 请求处理」添加或编辑对应实例；插件显示名现在为「酒馆预设后处理」。插件 key 没变，旧实例无需重建。

选择固定令牌分组及可选模型范围，不要绑定渠道。保存并启用实例。默认仍是：面板消息列表、整体、相对注入、前导 system/developer 块之后、保留每条角色。旧版配置继续按原方式运行。

原生兼容入口保留底层表单参数；完整跨层显隐和侧栏引导使用上面的可视化编辑器。每条消息的「本条单独设置位置」仅在「分开」模式生效。一个命名实例就是一套独立保存的预设，实例启停及分组/模型范围决定何时应用。多个匹配实例都会运行，因此备选预设通常只启用一套。

## 三种方式与两种处理单位

| 方式 | 实际改变 |
| --- | --- |
| 相对注入 `relative` | 在目标消息之前或之后新增 API 消息 |
| 嵌入 `embed` | 只修改目标消息的 `content`，不新增 API 消息，不修改其角色 |
| 深度注入 `depth` | 从历史末尾计数，在指定深度插入 API 消息 |

**整体**是一次定位的连续有序块。相对/深度注入仍保留每条消息的真实角色；不是把多个 role 塞进一个消息对象，也不是自动合成一个 system。

**分开**为每条启用消息分别处理。默认使用上方面板设置；勾选条目的「本条单独设置位置」后使用该条目的设置。面板独立定位控件有自己的默认值；JSON 仅提供部分独立定位字段时，其余继承实例设置。所有目标均基于本实例收到的原始请求，先前新增的 user 不会改变后续「第二条 user」的含义。

### 整体嵌入如何保留结构

一个 API 消息只能有一个角色。因此混合角色预设整体嵌入时，要先明确序列化方式：

| `serialization` | 嵌入正文 |
| --- | --- |
| `plain` | 按顺序拼接所有正文 |
| `labels`（旧运行时默认；新编辑器默认 plain） | `[system]`、`[user]`、`[assistant]` 等标签与正文 |
| `json` | 有序 `{role, content}` 数组的 JSON **文本** |

`separator` 控制文本分隔符，默认两个换行。JSON 内部结构使用标准 JSON 排版；外部与原正文之间仍使用分隔符。

例如预设包含 user 的 `P` 和 assistant 的 `Q`，将其整体以纯正文嵌入原 system `S` 后，实际是：

```json
{"role":"system","content":"S\n\nP\n\nQ"}
```

不是三条 system，也不是在 content 中增加具有实际权限的嵌套消息。选择角色标签或 JSON 只保留文本结构，**不会保留嵌入前的 API 角色权限**。目标消息的 name、cache_control、工具信息等不改写。

## 目标与角色

角色目标可选 system、user、assistant、自定义角色；序号可选第一、第二、最后、倒数第二条，均可在前/后注入或嵌入。system 仅匹配 system；developer 请用自定义定位角色。

相对注入还支持「前导指令块」「请求开头」「请求末尾」。前导块之前是数组开头，之后是最前连续 system/developer 消息之后。开头/末尾是固定边界，不受前后开关影响。这三个边界不是现有消息，不能作为嵌入目标；改选明确的消息角色或正则。

每条预设消息支持 system、user、assistant、自定义。单条自定义角色留空时继承实例的自定义注入角色；原生表单的「覆盖所有条目的角色」可保留原角色或覆盖整套角色。自定义定位角色与自定义注入角色相互独立。非标准角色是否被接受，取决于 New API 转换链和上游，插件不伪造兼容性。

找不到目标时，选择跳过该项或报告错误。嵌入永远不会因为缺少目标而悄悄新增 system。可在编辑器中用插件示例试运行后保存。

### 深度定义

`depth=0` 为历史末尾；`depth=N` 为倒数第 N 条匹配历史消息之前。排除开头连续 system/developer 指令，以及 reasoning、工具调用、工具结果等非对话条目。历史中间的 system/developer 仍属于历史。支持全部对话角色、仅 user、仅 assistant、自定义角色计数。深度超过历史数量时放到历史开头，保留前导指令在前。

已有、可配对的工具调用/结果区间不可拆开：若目标间隙落入区间，「之后」移到整个区间之后，「之前」及深度注入移到整个区间之前。支持 Chat tool_calls、旧式 function_call，以及 Responses function/custom_tool call。不会补写缺失的工具结果或修复原本无效的历史。

### 正则目标

选择正则目标后填写表达式、`i/m/s/u` 标志和角色筛选。序号选择匹配消息中的第一、第二、最后、倒数第二条，**不是同一消息中的第 N 次匹配**。

嵌入可选择消息正文边界，或该消息中首个匹配片段的前/后边界。正文多段时逐个文本段查找，不跨段拼接，不扫描图片 URL、工具参数或序列化后的整个请求。正则不存在 `g/y` 状态；无效语法保存时报告。正文中的 `$&`、反斜杠等是字面文本，不作为替换表达式解释。

带非空 annotations 的文本段不允许内部正则嵌入，以免破坏偏移；可改用消息边界嵌入。正则由可信管理员配置，避免高成本表达式。

## 整份 JSON 导入

将「编辑方式」改成「导入预设内容 JSON」，在对应字段粘贴完整对象并保存。面板列表与 JSON 来源互斥，不会重复注入。

原生格式：

```json
{
  "version": 2,
  "name": "示例预设",
  "messages": [
    {"role":"system","content":"说明假设。"},
    {"role":"user","content":"先给结论。"},
    {"role":"system","content":"检查边界条件。","override":true,"mode":"depth","depth":0}
  ]
}
```

全局处理方式由面板选择。最后一条的独立深度设置在「分开」时生效；「整体」时整组服从统一位置。消息字段与面板相同，另可保留名称及 enabled 开关，最多 512 条。[完整示例](examples/native-preset.json)。

### 文件读取，不必逐条添加

下载并直接打开 [tools/importer.html](tools/importer.html)，选择本地 JSON 文件，检查后点「复制预设 JSON」，一次粘贴到宿主的预设字段并保存。也可下载整理后的 JSON。消息数组会包装成原生预设对象。页面不联网、不读取密钥、不另建存储。

**当前宿主 configSchema 没有文件上传控件。** 因此这里提供的是本地文件导入辅助页，而不是声称 JS 插件已经往宿主表单增加了上传按钮。最终持久化仍由 New API 保存实例完成。

命令行可进行更完整的插件校验，并在 stderr 输出兼容性提示：

```sh
node tools/import-preset.mjs preset.json > normalized-preset.json
node tools/import-preset.mjs preset.json --config --separate --order-id=100001 > instance-config.json
```

第一个输出粘贴到「预设 JSON」字段。第二个是完整实例 config，不能当作内层预设粘贴；供配置/API 工具使用。CLI 与运行时共享解析器，不维护另一份规则实现。

### SillyTavern 兼容范围

支持含 `prompts`、`prompt_order` 的静态提示词预设：遵守排序及 enabled，未列入当前排序组的提示词不会自动启用；动态 marker 不作为正文。选择排序组默认 `100001`，找不到但只有一组时使用该组，有歧义则报告错误。

「分开」会映射 chatHistory 之前/之后的位置及 injection_depth；同深度按 user、assistant、system 角色顺序，再按 injection_order 升序，平级保留原顺序。「整体」按 prompt_order 收集正文，统一使用面板位置，不再保留分散深度。

这不是完整 SillyTavern 运行时：不生成角色卡、世界书、动态 marker，不执行 STscript 或宏，也不应用采样参数。`{{…}}` 保留原文，CLI 给出提示；使用这些功能的预设应先在原环境展开为静态文本。带非空生成类型触发器的启用条目会被拒绝，因为普通 API 请求无法可靠区分 normal/swipe/quiet 等状态。[静态酒馆示例](examples/tavern-static.json)。

## 协议、媒体与持久化

Chat 使用 messages；Responses 支持字符串或数组 input。Responses 的字符串 instructions 作为第一个虚拟 system 目标：嵌入直接改 instructions，之后注入放到 input 开头；在 instructions 之前插入 input 消息无法表达，会报告错误。

Responses 引用 `previous_response_id` 或 `conversation` 且不为 null 时沿用旧版透传规则，不重复注入服务端历史。更改预设后应开启新链；无法在网关修改已有远程历史。

原有多模态对象不被整体复制回请求。字符串只改文本叶子，多段 content 的边界嵌入只加入新文本段；整条原消息、图片、缓存字段、reasoning、phase、工具及流式选项保留。插件不修改响应，不把注入消息写回客户端历史，不替换模板或添加时间戳。每次普通请求使用自己的客户端历史重新处理；若客户端自行重复提交已经注入的内容，插件不会凭文本猜测去重。

只处理上述接口的早期 JSON ingress；late ingress、表单、其他协议均透传。固定令牌分组生效早于渠道转换；不要依赖 auto 路由后才选定的分组。使用 FC 网关时把插件限制在外层固定分组，内部回调使用不匹配该实例的分组，避免二次处理。插件不创建模型/渠道，也不为只支持 Chat 的网关新增 Responses。

JS 和实例配置保存在 New API 主数据库。SQLite 部署保留现有 `/data` 挂载（或实际 SQLITE_PATH），使用 SQL_DSN 时保留相应数据库。更新容器不需要另迁一份预设目录。新增预设影响输入 token 和缓存前缀；是否命中供应商缓存取决于实际请求和供应商规则。

## 测试

```sh
npm test
npm run check:editor
docker run --rm -v "$PWD:/workspace:ro" -w /workspace calciumion/new-api:v1.0.0-rc.52 plugin lint plugin.js
docker run --rm -v "$PWD:/workspace:ro" -w /workspace calciumion/new-api:v1.0.0-rc.52 plugin test plugin.js --fixture fixtures/ingress.json
docker run --rm -v "$PWD:/workspace:ro" -w /workspace calciumion/new-api:v1.0.0-rc.52 plugin test plugin.js --fixture fixtures/processor-v2.json
docker run --rm -v "$PWD:/workspace:ro" -w /workspace calciumion/new-api:v1.0.0-rc.52 plugin test plugin.js --fixture fixtures/ui-v2.1.json
```

CI 保留旧版测试及其 400 轮随机不变性检查，增加编辑器状态测试、800 次编译一致性检查、三套宿主夹具和真实 Chromium 的 21 项交互测试。浏览器环境与运行命令见[编辑器指南](docs/editor-guide.zh-CN.md)及英文 README；这些不是生产 New API 登录/保存流程的端到端测试，也不代表已安装到你的生产实例。

## 契约依据

- [New API 插件 API 与配置字段](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/pluginkit/v1.md)
- [宿主配置校验](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/pluginkit/config_schema.go)
- [宿主字段渲染器](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/web/src/features/task-plugins/components/request-plugin-config-field.tsx)
- [SillyTavern Prompt Manager](https://docs.sillytavern.app/usage/prompts/prompt-manager/)

[MIT](LICENSE)，版权所有 2026 Elian Derstedt。
