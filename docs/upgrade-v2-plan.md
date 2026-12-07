# Tavern preset processing v2 — implementation plan

Baseline: `aab82c0372504e6350a5030d6b4162c73408d514` (v1.1.0).
Plugin key stays `context_preinject`; deployable artifact remains one dependency-free JS file.
Host contract: New API v1.0.0-rc.52, early ingress for Chat Completions and Responses.

## Semantic contract

Three processing modes: `relative` inserts new messages at an anchor; `embed` changes
only the selected existing message's content (or Responses instructions); `depth`
inserts at a history depth. Grouping is independent: `whole` uses one placement for
an ordered, contiguous multi-role block; `separate` permits per-entry overrides.
Whole insertion MUST NOT flatten mixed-role messages or invent a nested messages
field. Whole embedding MUST flatten to text because an API message has one role.
Offer plain joined text, role-labelled text, and JSON text serialization. Labels
inside text are not API roles. The target's role and metadata are never changed.

Relative/embed targets: leading instruction boundary (legacy insertion only),
system, user, assistant, custom role, regex, start/end (insertion only).
Role anchors choose first, second, last, or penultimate. Count original messages,
not injected messages. Regex selects matching messages by the same occurrence;
optional embedded match-boundary positioning uses the first match in the selected
message. Search individual textual content parts, never media, tools, JSON serialization
or joins across content-part boundaries. Flags: i/m/s/u; no stateful g/y.

Depth zero appends; depth N inserts before the Nth matching history message from
the end. Leading system/developer prefix is excluded; non-message reasoning/tool
items are not counted. Filter depth by all conversational roles, user, assistant,
or a custom role. Excess depth clamps to the start of history, not before system.
Missing relative/embed anchors: explicit `skip` or `error`, never secretly create
a second system message. Tool call/output spans are atomic insertion boundaries;
positions inside them move before/after the span according to the selected side
(depth uses before), preserving the complete tool transaction.

All placement and regex decisions use the ingress snapshot. Plan narrow content
patches first, then insertions; offsets at identical boundaries preserve preset
order. Do not replace existing message arrays/objects with sanitized request views.
String content is edited at its leaf; multipart boundary embedding adds a text part
inside the same content array. Regex substring embedding edits only its text leaf;
annotated text cannot be edited internally because annotation offsets would become
invalid. Whole embedding is one serialized block, not N independent modifications.

Responses `instructions` is a virtual system anchor. Embedding edits `/instructions`.
Insertion after it maps to input start; insertion before it is not representable and
must be reported. String input is locally normalized and replaced only because it
contains no media. Server-side history references retain the v1 bypass rule.

## Configuration and imports

All options are declared in the native `configSchema`, with `visibleWhen` hints.
Flat fields in each message entry avoid exceeding the host's four-level schema depth.
Per-entry placement overrides are active only in separate mode. The same canonical
configuration is accepted from the panel and a versioned native preset JSON.
An explicit source switch avoids accidentally injecting panel AND imported messages.

Native source accepts `{version: 2, messages: [...]}`. Imported messages have the same
fields as panel messages. Placement comes from the panel defaults; per-entry placement
is used only when enabled in separate mode. Roles: system/user/assistant/custom, with
per-entry custom role falling back to the instance custom role.

SillyTavern import accepts `prompts` and `prompt_order`. Respect selected order,
enabled state, depth, order, and roles. Default order selector is 100001; if absent,
a unique available order may be used; ambiguous choices fail instead of guessing.
Unlisted prompts stay unlisted. Dynamic markers are skipped, with import warnings;
chatHistory separates before/after-history relative entries. Whole mode explicitly
overrides imported placement, while separate mode honors it. Runtime macros are not
a pretend macro engine: keep their text and surface a warning. Generation triggers
cannot be inferred from an API request: reject active trigger-restricted entries.
Sampling settings, character cards, world info and STscript are outside this plugin.

The host schema has no file-upload widget. Ship a local browser importer with a real
file selector that prepares a complete preset object for the panel JSON field, plus
a Node CLI that validates/normalizes a file through the same plugin implementation.
Do not add a custom server, host fork, credentials, fetches or fragile DOM injection.
The host persists the imported JSON as part of the existing named instance.

## Architecture

1. Schema helpers generate only the host-supported schema subset.
2. Source normalization and validation produce canonical entries and import warnings.
3. A pure planner resolves original anchors, serializes blocks, and collects edits.
4. A patch emitter preserves media, metadata, ordering and existing request fields.
5. Existing ingress eligibility/history guards remain unchanged.

No runtime dependency, global mutable configuration/cache, network request, or dynamic
code execution. Validate user mistakes when saving, with useful errors. Do not build
a generic rule language, provider adapter hierarchy, or persistence subsystem.

## Pre-implementation reviews (separate passes, same implementer)

### Pass A: requirements and semantics

Found ambiguity: whole does not mean one API message. Resolved above with contiguous
role-preserving blocks for insertion and explicit text serialization for embedding.
Found ambiguity: a virtual Responses system cannot be preceded by input. Reject that
impossible ordering; support embedding and insertion after it.
Found stale-index risk: separate entries must not count earlier inserted users. Use
an immutable source snapshot and stable ordered edits.
Found missing-target risk: embedding cannot silently turn into insertion. Explicit
skip/error only. Found depth ambiguity: document counted history and clamping.

### Pass B: architecture and host integration

Found media corruption risk: full-array replacement would copy host placeholders.
Only patch textual leaves/add new parts/messages. String Responses input is safe.
Found host UI gap: schema cannot add a file chooser. Provide a transparent companion
file importer rather than claiming a native upload button exists.
Found schema nesting risk: per-entry overrides stay flat. Found tool protocol risk:
resolve transaction-safe gaps. Found importer risk: preserve disabled/order semantics
and reject ambiguous orders/triggers; warn about unavailable runtime state.
Decision: design ready for implementation with these constraints.

## Acceptance gates

- Original fixture behavior and existing tests remain green.
- Unit matrix: three modes × two groupings; four occurrences; all roles; before/after;
  first/last/multiple system messages; missing anchors; empty/disabled entries.
- Whole embed JSON/label/plain structure and order; per-entry mixed operations.
- Regex exact leaf targeting, flags, malformed syntax, no match, zero-width and Unicode.
- Depth counting/clamping; tool call/output transactions; Responses instructions,
  string/array input, server-side history guards and annotated output.
- Multimodal body preservation using sanitized views and unsanitized application.
- Native/ST imports, order selection, disabled entries, markers, trigger rejection,
  custom roles, unknown input shapes, duplicate identifiers and immutable arguments.
- Deterministic randomized invariant tests and schema/UI reachability checks.
- Run Node tests in multiple rounds; run official host lint and fixtures in repository CI.
- Post-implementation passes: requirements coverage, adversarial/code simplicity review,
  and final remote diff/check verification. Record findings and actual evidence.
- PR targets main; merge only the verified head after green checks, using user's authorization.
