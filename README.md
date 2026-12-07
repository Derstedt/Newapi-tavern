# Tavern Preset Processor

[简体中文](README.zh-CN.md) · [Design](docs/upgrade-v2-plan.md) · [Review record](docs/upgrade-v2-review.md)

A dependency-free, single-file New API request processor for ordered presets.
Insert relative to a message, embed into its existing content, or inject at a history
depth. Process the preset as one block or position each entry separately. Import a
native JSON preset or the static prompt portion of a SillyTavern preset.

| Contract | Value |
| --- | --- |
| Plugin key / version | `context_preinject` / `2.0.0` |
| Tested host contract | New API `v1.0.0-rc.52`, plugin API v1 |
| Stage | Early ingress, before protocol conversion |
| Endpoints | `/v1/chat/completions`, `/v1/responses` |

## Install and upgrade

Upload [plugin.js](plugin.js) in New API's Plugins screen and activate 2.0.0. Add or
edit a **Tavern Preset Processor** instance under **Request processing**. The plugin
key is unchanged, so existing instances need not be recreated.

Bind a fixed token group and optional model scope, not a channel. Save and enable the
instance. All options are native schema-driven controls. Existing v1 configurations
retain their behavior: panel source, whole block, relative insertion after the leading
system/developer prefix, preserving each configured role.

One named instance stores one preset. Multiple matching enabled instances all execute;
usually enable only one alternative preset per scope. This plugin registers no models
or channels and needs no service, build, runtime dependency or separate database.

## Processing semantics

`relative` adds API messages before/after an anchor. `embed` changes content inside the
selected existing message and never creates another API message or changes its role.
`depth` adds messages at a counted history depth.

`whole` resolves one placement and keeps insertion entries contiguous, ordered and in
their actual roles. It does **not** flatten mixed-role messages. `separate` processes
entries individually; an entry's `override` enables its own placement fields. Otherwise
it uses the global placement. Panel override controls have their own defaults; partial
JSON overrides inherit unspecified placement fields from the instance. All anchors
refer to the original request seen by this instance, never earlier injected entries.

### Whole embedding

One API message has one role. Whole embedding therefore serializes the entire ordered
preset into one text block, using `plain` joined content, `labels` such as `[user]`
(the default), or an ordered `{role, content}` array as `json` **text**. Labels and JSON
retain textual structure, not API-role authority. The target keeps its existing role.
`separator` defaults to two newlines.

Embedding user `P` and assistant `Q` into system `S` in plain mode yields exactly:

```json
{"role":"system","content":"S\n\nP\n\nQ"}
```

## Placement controls

Role targets are system, user, assistant or a custom role. Select first, second, last
or penultimate, then before/after. System matches system only; use a custom target for
developer. Injection roles and custom target roles are independent. Per-entry custom
injection roles fall back to the instance custom role. `role_override` can preserve or
replace the configured injection roles; it never changes an embedding target's role.
Nonstandard roles still require support from the gateway/conversion path/upstream.

Relative insertion additionally offers `head` (before/after the leading instruction
block), `start`, and `end`. Start/end are fixed boundaries regardless of side. These
are not messages and cannot be embedding targets. Missing anchors can explicitly skip
the entry/block or report an error; embedding never manufactures a new system message.

Depth zero appends. Depth N inserts before the Nth matching history message from the
end. Exclude the leading system/developer prefix and non-message reasoning/tool items;
mid-history system/developer messages count. Count all conversational roles, only user,
only assistant or a custom role. Excess depth clamps to history start after the prefix.

Known paired tool-call/result spans are atomic. A requested gap inside a transaction
moves after the complete span for `after`, or before it for `before` and depth mode.
Chat tool_calls, legacy function_call and Responses function/custom_tool calls are
covered. Missing outputs and otherwise invalid original histories are not repaired.

### Regex

Regex anchors filter original messages by textual content and optional role, with
`i/m/s/u` flags. Occurrence counts matching **messages**, not matches within one message.
Embedding may use the message boundary or the first matching span's boundary inside
the selected message. Search text parts independently, never media URLs, tool arguments,
serialized request JSON or synthetic joins across parts. Invalid regex is rejected on
save; stateful g/y flags are not supported. Inserted `$&` and backslashes remain literal.

Interior edits of annotated text are rejected because offsets would become invalid;
use message-boundary embedding instead. Regex configuration is for trusted admins;
avoid computationally expensive expressions.

## Import complete presets

Switch **Preset source** to **Preset JSON**, paste the complete object and save. This
source replaces, rather than supplements, the panel list. Native format:

```json
{
  "version": 2,
  "name": "Example",
  "messages": [
    {"role":"system","content":"State your assumptions."},
    {"role":"user","content":"Give the conclusion first."},
    {"role":"system","content":"Check boundary conditions.","override":true,"mode":"depth","depth":0}
  ]
}
```

Global settings remain in the panel; entry placements are honored in separate mode.
Up to 512 entries are supported. Entries share the panel schema, including enabled,
name, role, custom_role, content, override and placement fields. Editor metadata is
never forwarded upstream. See [native example](examples/native-preset.json).

Open [tools/importer.html](tools/importer.html) locally to choose a JSON file, inspect it,
and copy the complete preset into the panel in one operation. Arrays are wrapped as
native preset objects; normalized JSON can be downloaded. The page works offline,
reads no credentials and uses no additional storage.

**The current host config schema has no file-upload widget.** This is a companion file
reader, not a fictional native upload control. It checks JSON structure; the plugin
validates actual roles, positions, orders and regex when the host saves the instance.

The CLI shares the runtime parser and prints compatibility warnings to stderr:

```sh
node tools/import-preset.mjs preset.json > normalized-preset.json
node tools/import-preset.mjs preset.json --config --separate --order-id=100001 > instance-config.json
```

The first output belongs in the Preset JSON field. `--config` produces a whole instance
config for configuration/API tooling, not the inner preset field.

### SillyTavern subset

Import `prompts` and `prompt_order`, preserving enabled state and selected ordering.
Unlisted prompts stay inactive. Default order ID is 100001; a unique available group
is accepted when that ID is absent, while ambiguous groups fail explicitly.

Separate mode maps prompts before/after chatHistory and in-chat depth. Same-depth
prompts sort by user, assistant, system role, then ascending injection_order, retaining
stable ties. Whole mode retains prompt order and deliberately overrides dispersed
placements with the global target. See [static Tavern example](examples/tavern-static.json).

This is not a SillyTavern client runtime: dynamic markers, character/world state,
STscript, macros and sampling options are not executed. `{{...}}` stays literal and
is reported by the CLI. Expand runtime-dependent prompts to static text before import.
Active generation-trigger-restricted entries are rejected rather than silently used
for every request, because an ordinary API call cannot identify swipe/quiet/etc.

## Protocol and preservation boundaries

Responses accepts string or array input. String `instructions` is a virtual first
system target: embedding changes `/instructions`; insertion after it maps to input
start. Inserting input messages before instructions is not representable and reports
an error. Requests with non-null `previous_response_id` or `conversation` retain the
v1 bypass behavior. Start a new chain after changing a preset.

Existing media-bearing objects are never copied back from sanitized request views.
Text edits patch only leaves; multipart boundary embedding adds fresh text parts.
Original media, tools, reasoning, phase, cache controls and streaming options remain.
The processor does not modify responses or client-visible history and adds no template
expansion, timestamps or random identifiers. Normal requests process their own original
client history again. It does not guess deduplication from repeated prompt text.

Other protocols, forms and late ingress pass through. Fixed token groups apply early;
a channel binding or a group resolved only after auto routing is too late. With an FC
gateway, scope the processor to the outer fixed group and use a non-matching internal
group to prevent a second pass. Installing this plugin does not add Responses support
to a Chat-only gateway.

New API persists JS and instances in its main database. Preserve the existing /data
mount/SQLITE_PATH for SQLite, or the database selected by SQL_DSN. Added prompt content
changes input token usage and cache prefixes; provider cache rules still determine hits.

## Verify

```sh
npm test
docker run --rm -v "$PWD:/workspace:ro" -w /workspace calciumion/new-api:v1.0.0-rc.52 plugin lint plugin.js
docker run --rm -v "$PWD:/workspace:ro" -w /workspace calciumion/new-api:v1.0.0-rc.52 plugin test plugin.js --fixture fixtures/ingress.json
docker run --rm -v "$PWD:/workspace:ro" -w /workspace calciumion/new-api:v1.0.0-rc.52 plugin test plugin.js --fixture fixtures/processor-v2.json
```

CI retains legacy tests and runs new behavior/import/schema tests, 400 randomized
invariant trials and both official-host fixture sets. Passing CI does not install the
plugin in your production New API instance.

Sources: [host API](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/pluginkit/v1.md),
[config schema](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/pluginkit/config_schema.go),
[field renderer](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/web/src/features/task-plugins/components/request-plugin-config-field.tsx),
[Tavern Prompt Manager](https://docs.sillytavern.app/usage/prompts/prompt-manager/).

[MIT](LICENSE), copyright 2026 Elian Derstedt.
