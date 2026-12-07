---
changelogVersion: 1
plugin: "context_preinject"
version: "1.1.0"
locale: "en"
translations:
  zh-CN: CHANGELOG.zh-CN.md
---
# Changelog

## [1.1.0]

### Added

- Add a separate **Custom role** field per instance, with `system` as its default.
- Add **Custom** to each message's role dropdown. All messages using it read the shared field when assembling Chat Completions or Responses requests.

### Migration

- Existing user/assistant conversations retain their behavior. Older instances acquire the new field's default when saved; no configuration migration is required.
- Editing a custom role changes the corresponding injected roles and prompt prefix. When no message uses Custom, editing the field alone does not affect the request.
