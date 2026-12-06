---
changelogVersion: 1
plugin: "context_preinject"
version: "1.0.1"
locale: "zh-CN"
---
# Changelog

## [1.0.1]

### Fixed

- 将插件网站地址更新为公开仓库 `Derstedt/Newapi-tavern`。

### Migration

- 已安装上轮交付的 1.0.0 文件时，上传并激活 1.0.1 即可。`context_preinject` key 和配置结构保持不变，已保存实例继续保留原有对话。
- New API 要求不同源码使用不同插件版本，因此本次递增版本号；请求处理行为保持不变。
