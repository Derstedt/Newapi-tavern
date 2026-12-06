# 审查与验证记录

## 计划审查 — 2026-12-07

两个独立子代理在生产代码编写前审查设计规格与实施计划，均通过，无阻塞项。

| 审查者 | 范围 | 结果 |
| --- | --- | --- |
| preinject_contract | New API rc.52 实际契约、early/late ingress、原生编辑器、多实例、数据库持久化、CLI | 通过；补充 fixture 顶层与完整 config、Docker CLI 的准确命令 |
| preinject_semantics | Chat/Responses 内容、服务端历史、多实例选择、缓存、FC 回环、验收有效性 | 通过；要求媒体测试分别使用脱敏视图和真实请求，并比较完整结果 |

已采纳：数组只插入新消息；只在 early ingress 执行；多实例使用宿主作用域；Responses 服务端历史引用透传；JS 和编排均使用主数据库持久化。

## 实施与验证

使用测试先行开发：Chat 用例先因缺少注入失败；随后 Responses 字符串/数组、历史引用/入口范围、缺省内容形态的用例先失败，再分别补齐最小实现。每轮修改后重新运行行为测试。

另由未编写生产代码的代理从规格独立推导 12 个 golden fixture 的预期结果，同一份 fixture 供 Node 和宿主 CLI 重放。

本地 `node --check plugin.js` 通过；`node --test` 共 20 项通过（8 项完整请求行为测试 + 12 项 fixture），0 失败、0 跳过。

## 第一轮代码审查 — 2026-12-07

| 审查者 | 范围 | 结果 |
| --- | --- | --- |
| preinject_code_review | 生产实现、元信息、配置、测试真实性、媒体/缓存/历史、简洁性 | 通过；独立运行 20 项测试全部通过，无阻塞或需修正代码问题 |
| preinject_semantics | Chat/Responses 内容与续接、客户端历史、多预设状态、缓存前缀 | 通过；独立运行 20 项测试全部通过，无需新增 guard 或状态 |

## 第二轮完整交付审查 — 2026-12-07

| 审查者 | 独立审查范围 | 结果 |
| --- | --- | --- |
| preinject_code_review | 双语安装/持久化说明、协议边界、CHANGELOG、LICENSE、CI 命令 | 通过；发现并复查了安装菜单名修正 |
| preinject_contract | 生产元信息/schema/samples、补丁数量上限、宿主接口、fixture 格式 | 通过；没有需要增加的生产逻辑 |

修正：README 的安装入口从旧称“任务插件”改为 rc.52 实际的“插件（`/task-plugins`）→ 上传插件”。复查后没有剩余阻塞项。

真实 New API CLI 检查已在 GitHub Actions 的官方镜像中执行，结果见下节；未在用户生产容器安装。

## 公开仓库交付

用户创建公开仓库 `Derstedt/Newapi-tavern` 后，通过 GitHub 连接器提交分支与 PR。沿用仓库已有的 MIT LICENSE 和版权署名。

交付版本更新为 `1.0.1`：上轮已提供可安装的 `1.0.0`，更换 `meta.website` 会改变源码，递增版本符合宿主同 key/version 源码不可变的要求。`ingress`、插件 key 和配置 schema 未改变。

发布前轻量独立复核确认已有测试、审查和部署材料完整；仓库名变化不影响测试或宿主 CLI 路径。

## 官方宿主验证 — 2026-12-07

[PR #1](https://github.com/Derstedt/Newapi-tavern/pull/1) 已创建。[GitHub Actions 运行](https://github.com/Derstedt/Newapi-tavern/actions/runs/47701877110) 成功，Node 22 与官方 `calciumion/new-api:v1.0.0-rc.52` 镜像实际执行了下列检查：

| 检查 | 结果 |
| --- | --- |
| `npm test` | 20 项通过，0 失败 |
| `new-api plugin lint plugin.js` | `plugin context_preinject@1.0.1 is valid` |
| `new-api plugin test plugin.js --fixture fixtures/ingress.json` | `plugin fixture passed: 12/12 cases` |

源码 ZIP 含 13 个文件，已核对可正常读取，独立 JS 与 ZIP 中的 `plugin.js` 内容一致。生产实现仍为单文件 88 行；这次交付只更新版本和仓库地址，没有改变 ingress 行为。
