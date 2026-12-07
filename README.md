# Tavern Preset Processor

[简体中文](README.zh-CN.md) · [UI design](docs/ui-v2.1-plan.md) · [UI review](docs/ui-v2.1-review.md) · [Editor guide (Chinese)](docs/editor-guide.zh-CN.md)

A dependency-free, single-file New API request processor for ordered presets. Insert
relative to a message, embed inside its existing content, or inject at a history depth.
Process a preset as one block or position its entries separately.

| Contract | Value |
| --- | --- |
| Plugin key / version | `context_preinject` / `2.1.0` |
| Tested host | New API `v1.0.0-rc.52`, plugin API v1 |
| Stage | Early ingress, before protocol conversion |
| Endpoints | `/v1/chat/completions`, `/v1/responses` |

## Guided configuration in v2.1

The companion editor has mode-aware controls, a file-import sidebar, examples for every
embedding format, and a live request preview using the same processing engine. It is
an actual offline editor, **not an extension of New API's native sidebar**. The host
supports sibling-only field conditions; it does not expose arbitrary plugin UI or a
file-upload widget. The compatibility form remains available for existing instances.

Download `newapi-tavern-v2.1-editor` from a successful Actions run (30-day retention),
or build the offline page with Node 22:

```sh
npm run build:editor
```

Open the generated `tools/editor.html`. No npm install, server, credentials or runtime
dependency is required. The generated HTML is not committed; CI builds and distributes
it alongside `plugin.js`, a configuration example and the guide.

Configure the preset, review the actual request, then copy/download the **complete
configuration package**. Upload and activate `plugin.js` in New API, edit the request
processing instance, choose **Editing method → editor** (可视化编辑器完整配置), paste the
package and save. This mode hides the old native parameter fields and does not combine
them with the package. The page does not write directly to a production server.

The editor shows only controls relevant to the enabled entries' effective operations,
including mixed per-entry modes. Uniform role override hides per-entry role inputs.
Plain embedding hides roles altogether; labelled/JSON embedding keeps textual role
fields and explains that they are not API authority. Custom names, regex flags and
custom separators are opt-in. Separators have visible choices and an escaped readout.

Files are parsed and inspected before explicit replace/append/restore. Native presets,
message arrays, static Tavern presets and older complete CLI configs are supported.
A configuration package restores positions, roles and formatting, not just text. Export
saves the current effective configuration; inactive editing drafts are retained only in
the current page. Refreshing the page loses unexported edits.

The preview runs in a cancellable Worker with a 1.5-second limit, so a costly regex does
not freeze the editor. Errors clear stale output. No HTTP requests or user-data storage
are added. This browser limit does not change the gateway's runtime limits.

## Install, upgrade and scope

Upload `plugin.js` under Plugins and activate 2.1.0. Add/edit **Tavern Preset Processor**
under Request processing. The key is unchanged; old v1/v2 instances retain their stored
behavior, including labels as the runtime default. Only fresh guided-editor drafts
start with plain embedding.

Bind a fixed token group and optional model scope, not a channel. Save and enable the
instance. Default legacy behavior remains insertion after the leading system/developer
prefix, preserving configured roles. One named instance stores one preset; multiple
matching enabled instances all execute. Usually enable only one alternative per scope.

The plugin registers no models/channels and requires no service, build or separate
database. Only the optional editor HTML has a build step. New API persists JS and
instances in its existing main database; preserve the database/volumes during upgrades.

## Processing semantics

`relative` adds API messages before/after an anchor. `embed` edits an existing message's
content without adding an API message or changing its role. `depth` adds messages at a
counted history depth. `whole` locates once and keeps the inserted block contiguous,
ordered and in its actual roles. `separate` allows each entry's `override` to choose its
own placement; otherwise it inherits global placement. All anchors refer to the input
snapshot, never earlier injected entries.

Whole embedding serializes the ordered preset as joined `plain` content, `labels`
such as `[user]`, or an ordered `{role, content}` array as `json` **text**. The target's
API role remains unchanged. For user P and assistant Q embedded after system S:

```json
{"role":"system","content":"S\n\nP\n\nQ"}
```

Role labels and JSON preserve textual structure, not nested API messages. `separator`
defaults to two newlines. JSON's internal formatting is fixed; the separator still joins
the JSON block to the original content. Relative/depth insertion does not use separators.

Role anchors support system/user/assistant/custom with first/second/last/penultimate
occurrences. System matches system only; use custom for developer. Target and injection
roles are independent. Custom entry roles fall back to the instance custom role unless
explicitly replaced. `role_override` can replace all entry roles, never an embedding
target's role. Nonstandard API roles require upstream support.

Relative insertion also supports `head` (the leading instruction block), `start` and
`end`. Start/end are fixed array boundaries, not embedding targets. Missing anchors skip
or error according to the configured policy; embedding never manufactures a system.

Depth 0 appends; N inserts before the Nth matching history message from the end. Leading
system/developer and non-message reasoning/tool items are excluded; in-history system/
developer messages still count. Count all conversational messages, user, assistant or a
custom role. Excess depth clamps to history start after the prefix.

Known paired tool-call/result intervals are atomic. An insertion inside one moves after
the complete span for `after`, or before it for `before` and depth mode. Chat tool_calls,
legacy function_call and Responses function/custom_tool calls are covered; invalid or
incomplete original histories are not repaired.

### Regex

Regex anchors search original text parts and optionally filter roles, with i/m/s/u
flags. Occurrences count matching messages, not matches within one message. Embedding
may use the message boundary or its first matching span. Media URLs, tool arguments and
synthetic cross-part joins are not searched. Invalid regex fails validation; g/y are
not supported. Inserted dollar signs and backslashes remain literal.

Interior edits of annotated text are refused to preserve offsets; use boundary embedding.
Regex is administrator configuration; avoid costly expressions even with browser preview
isolation.

## Preset imports and complete packages

The compatibility **json** source accepts `{ "version": 2, "messages": [...] }` or a
static Tavern `prompts`/`prompt_order` object. It replaces the panel list. Global placement
still comes from the surrounding native form. Entries may include enabled, name, role,
custom_role, content, override and placement fields; maximum 512. Metadata is not sent
upstream. See [native example](examples/native-preset.json).

The original [file reader](tools/importer.html) and CLI remain supported:

```sh
node tools/import-preset.mjs preset.json > normalized-preset.json
node tools/import-preset.mjs preset.json --config --separate --order-id=100001 > instance-config.json
```

The first output belongs in the preset-content JSON field. The complete CLI config can
also be imported into the guided editor. The new editor source expects a separate package:

```json
{
  "kind": "newapi-tavern-config",
  "version": 1,
  "config": {
    "source": "panel",
    "mode": "relative",
    "target": "head",
    "messages": [{"role":"system","content":"State your assumptions."}]
  }
}
```

Only one package layer is accepted; inner source must be panel/json. See the [complete
example](examples/editor-config.json). Do not paste a complete package into the older
preset-content field.

Tavern import preserves the selected order and enabled state; unlisted prompts stay
inactive. Default order ID is 100001; a unique available group is accepted, ambiguous
groups require selection. Separate processing maps before/after chatHistory and in-chat
depth. Same-depth ordering uses user/assistant/system then injection_order, with stable
ties. The guided editor converts this to editable static rows; that order becomes the
list order. Whole runtime processing retains prompt order and uses the global position.

Dynamic markers, character/world state, scripts, macros and sampling settings are not
executed. Macros stay literal and generate visible warnings. Active generation-specific
triggers are rejected rather than silently widened to all requests. This is not a
SillyTavern runtime. See [static example](examples/tavern-static.json).

## Protocol and preservation boundaries

Responses accepts string/array input. String instructions is a virtual first system
anchor: embedding edits instructions; insertion after it maps to input start. Inserting
before independent instructions is not representable and errors. Non-null
previous_response_id or conversation preserves the legacy bypass; start a new chain
after changing the preset.

Existing media-bearing objects are not copied back from sanitized views. Text edits use
narrow patches; multipart boundary embedding adds fresh text parts. Original media,
tools, reasoning, phase, cache and streaming options are preserved. No template
expansion, timestamps, random identifiers, response rewriting or text-based deduplication
is added. Added input content changes token use and cache prefixes.

Other protocols, forms and late ingress pass through. Fixed groups apply early; channel
bindings or groups resolved only after auto routing are too late. With an FC gateway,
use a non-matching internal group to avoid a second pass. This plugin does not add
Responses support to a Chat-only gateway.

## Verification

```sh
npm test
npm run check:editor
python3 -m venv .venv-browser
.venv-browser/bin/pip install playwright==1.57.0
.venv-browser/bin/python -m playwright install --with-deps chromium
.venv-browser/bin/python test/editor_browser.py

docker run --rm -v "$PWD:/workspace:ro" -w /workspace calciumion/new-api:v1.0.0-rc.52 plugin lint plugin.js
for fixture in fixtures/ingress.json fixtures/processor-v2.json fixtures/ui-v2.1.json; do
  docker run --rm -v "$PWD:/workspace:ro" -w /workspace calciumion/new-api:v1.0.0-rc.52 plugin test plugin.js --fixture "$fixture"
done
```

CI retains all legacy tests and fixture sets and adds editor-state/property tests and
real Chromium interactions. Browser tests load the built offline page without bypassing
CSP; they are not production New API E2E. Passing CI does not install the plugin.

Sources: [host API](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/pluginkit/v1.md),
[schema](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/pluginkit/config_schema.go),
[form renderer](https://github.com/QuantumNous/new-api/blob/v1.0.0-rc.52/web/src/features/task-plugins/components/request-plugin-config-rows.tsx).

[MIT](LICENSE), copyright 2026 Elian Derstedt.
