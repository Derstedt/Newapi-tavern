---
changelogVersion: 1
plugin: "context_preinject"
version: "1.1.0"
locale: "zh-CN"
---
# Changelog

## [1.1.0]

### Added

- 每个实例新增单独的**自定义角色**字段，默认值为 `system`。
- 消息身份下拉框新增**自定义**选项。所有选中此项的消息在组装 Chat Completions 或 Responses 请求时统一读取该字段。

### Migration

- 原有 user/assistant 对话保持原来的行为。旧实例保存时由宿主补入新字段默认值，无需迁移配置。
- 修改正在使用的自定义角色会改变对应注入消息的角色和提示词前缀；没有消息使用自定义时，仅修改该字段不影响请求。
