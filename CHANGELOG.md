---
changelogVersion: 1
plugin: "context_preinject"
version: "2.0.0"
locale: "en"
translations:
  zh-CN: CHANGELOG.zh-CN.md
---
# Changelog

## [2.0.0]

### Added

- Relative insertion, true in-message embedding and history-depth injection.
- Whole blocks or separate entry placements; first/second/last/penultimate role targets.
- Native system/user/assistant/custom roles, independent target roles and role override.
- Whole-embedding plain, role-labelled and JSON text structure; regex message/span anchors.
- Native JSON and static SillyTavern preset import, offline file reader and shared-parser CLI.
- Snapshot-based planning, narrow media-safe patches and atomic tool-transaction boundaries.
- Native panel controls, import/protocol regression tests and additional official-host fixtures.

### Migration

- Plugin key remains context_preinject. Existing v1 instances retain prepend behavior.
- Tavern dynamic macros, character/world state and scripts are not executed; trigger-specific
  active prompts are rejected. The file reader is a companion, not a native host upload widget.

## [1.1.0]

### Added

- Add a separate **Custom role** field per instance, with `system` as its default.
- Add **Custom** to each message's role dropdown. All messages using it read the shared field when assembling Chat Completions or Responses requests.

### Migration

- Existing user/assistant conversations retain their behavior. Older instances acquire the new field's default when saved; no configuration migration is required.
- Editing a custom role changes the corresponding injected roles and prompt prefix. When no message uses Custom, editing the field alone does not affect the request.
