import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { meta, preparePreset, ingress, unpackEditorConfig } from "../plugin.js";
import { HELP, MAX_IMPORT_BYTES, newDraft, newEntry, uiState, rowState, effectiveRule, changeMode, setOwnPlacement, compileDraft, exportEnvelope, exampleRequest, previewConfig, previewDraft, serializationExample, inspectImport, applyImport } from "../tools/editor/model.mjs";

const row = (content = "P", role = "user", extra = {}) => ({ ...newEntry(), content, role, ...extra });
const draft = extra => ({ ...newDraft(), messages: [row()], ...extra });
function freeze(object) { if (object && typeof object === "object") { Object.values(object).forEach(freeze); Object.freeze(object); } return object; }
function visible(field, values) { return Object.entries(field.visibleWhen ?? {}).every(([key, wanted]) => (Array.isArray(wanted) ? wanted : [wanted]).includes(values[key] ?? meta.configSchema.properties[key]?.default)); }

test("editor source hides every native legacy control and preserves panel default", () => {
  assert.equal(meta.configSchema.properties.source.default, "panel");
  assert.deepEqual(Object.entries(meta.configSchema.properties).filter(([, f]) => visible(f, { source: "editor" })).map(([key]) => key), ["source", "editor_config"]);
  assert(meta.configSchema.properties.source.description.zh.includes("editor.html"));
});

test("new editor defaults are simple; a legacy config still defaults to labels", () => {
  assert.equal(newDraft().serialization, "plain");
  assert.equal(newDraft({}).serialization, "labels");
  assert.equal(newEntry().enabled, true);
  assert.equal(newEntry().override, false);
});

test("complete package produces the same ingress effects, not double injection", () => {
  const d = draft({ target: "user", side: "before" });
  const envelope = exportEnvelope(d);
  const normal = { format: "openai", path: "/v1/chat/completions", config: envelope.config };
  const wrapped = { ...normal, config: { source: "editor", editor_config: envelope, messages: [row("ignored")], role_override: "custom", custom_role: "ignored" } };
  const body = exampleRequest();
  assert.deepEqual(ingress(wrapped, { body }), ingress(normal, { body }));
});

for (const invalid of [null, [], {}, { kind: "wrong", version: 1, config: {} }, { kind: "newapi-tavern-config", version: 2, config: {} }, { kind: "newapi-tavern-config", version: 1, config: [] }, { kind: "newapi-tavern-config", version: 1, config: { source: "editor" } }]) {
  test(`invalid/recursive package is rejected: ${JSON.stringify(invalid)}`, () => assert.throws(() => unpackEditorConfig(invalid)));
}

test("complete package and UI compiler do not mutate frozen inputs", () => {
  const d = freeze(draft({ grouping: "separate", messages: [row("P", "user", { override: true, mode: "embed", target: "system" })] }));
  const before = structuredClone(d);
  const result = exportEnvelope(d);
  assert.deepEqual(d, before);
  freeze(result);
  assert.equal(unpackEditorConfig(result), result.config);
  assert.doesNotThrow(() => previewConfig(result.config, freeze(exampleRequest())));
});

test("effective-mode matrix drives roles, formatting and per-entry visibility", () => {
  let combinations = 0;
  for (const grouping of ["whole", "separate"]) for (const mode of ["relative", "embed", "depth"]) for (const serialization of ["plain", "labels", "json"]) for (const policy of ["preserve", "system", "custom"]) for (const override of [false, true]) {
    const entry = row("P", "assistant", { override, mode: "embed", target: "system" });
    const d = draft({ grouping, mode, target: "system", serialization, role_override: policy, messages: [entry] });
    const effective = grouping === "separate" && override ? "embed" : mode;
    const view = uiState(d), rv = rowState(d, entry);
    assert.equal(view.hasEmbed, effective === "embed");
    assert.equal(view.needsRoles, effective !== "embed" || serialization !== "plain");
    assert.equal(rv.showRole, view.needsRoles && policy === "preserve");
    assert.equal(rv.showOverride, grouping === "separate");
    assert.equal(rv.showPlacement, grouping === "separate" && override);
    assert.equal(view.showDefault, grouping !== "separate" || !override);
    assert.doesNotThrow(() => compileDraft(d));
    combinations++;
  }
  assert.equal(combinations, 108);
});

test("a separate embed shows formatting even with a relative global default", () => {
  const d = draft({ grouping: "separate", messages: [row(), row("Q", "assistant", { override: true, mode: "embed", target: "system" })] });
  assert.equal(uiState(d).hasEmbed, true);
  d.messages[1].enabled = false;
  assert.equal(uiState(d).hasEmbed, false);
});

test("unused default rule is hidden and cannot block all-independent entries", () => {
  const d = draft({ grouping: "separate", mode: "relative", target: "regex", pattern: "(", messages: [row("P", "user", { override: true, mode: "embed", target: "system" })] });
  assert.equal(uiState(d).showDefault, false);
  assert.doesNotThrow(() => compileDraft(d));
  assert.equal(compileDraft(d).target, "head");
});

test("entering embedding changes an incompatible boundary and explains it", () => {
  for (const target of ["head", "start", "end"]) {
    const d = draft({ target });
    assert.match(changeMode(d, "embed"), /system/);
    assert.equal(d.target, "system");
    assert.doesNotThrow(() => compileDraft(d));
  }
  const d = draft({ target: "user" });
  assert.equal(changeMode(d, "embed"), "");
  assert.equal(d.target, "user");
});

test("per-entry placement starts from effective defaults, then can be switched off", () => {
  const d = draft({ grouping: "separate", target: "user", occurrence: "last", side: "before" });
  setOwnPlacement(d, d.messages[0], true);
  assert.equal(d.messages[0].occurrence, "last");
  d.messages[0].target = "system";
  setOwnPlacement(d, d.messages[0], false);
  assert.equal(effectiveRule(d, d.messages[0]).target, "user");
  setOwnPlacement(d, d.messages[0], true);
  assert.equal(effectiveRule(d, d.messages[0]).target, "system");
});

test("pure embedding drops irrelevant roles, invalid regex, depth and custom draft fields", () => {
  const d = draft({ mode: "embed", target: "system", serialization: "plain", custom_role: "", role_override: "custom", flags: "bad", pattern: "(", depth: NaN,
    messages: [row("P", "", { custom_role: 42 })] });
  assert.equal(uiState(d).needsRoles, false);
  assert.doesNotThrow(() => compileDraft(d));
  assert.equal(previewDraft(d, exampleRequest()).body.messages[0].content, "原始系统设定 S\n\nP");
});

test("active regex errors do block export instead of returning stale data", () => {
  const d = draft({ target: "regex", pattern: "(" });
  assert.throws(() => exportEnvelope(d), /regex/i);
  d.pattern = "U1";
  assert.doesNotThrow(() => exportEnvelope(d));
});

test("custom-role inputs are requested only when actually used", () => {
  const d = draft({ messages: [row("P", "custom")] });
  assert.equal(uiState(d).needsShared, true);
  d.messages[0]._ownCustom = true;
  assert.equal(uiState(d).needsShared, false);
  assert.throws(() => compileDraft(d), /填写名称/);
  d.messages[0].custom_role = "narrator";
  assert.equal(preparePreset(compileDraft(d)).entries[0].role, "narrator");
  d.role_override = "custom";
  d.custom_role = "developer";
  assert.equal(uiState(d).needsShared, true);
  assert.equal(rowState(d, d.messages[0]).showRole, false);
  assert.equal(preparePreset(compileDraft(d)).entries[0].role, "developer");
});

test("switching uniform role on and off retains row edits within the draft", () => {
  const d = draft({ messages: [row("P", "assistant")] });
  d.role_override = "system";
  assert.equal(preparePreset(compileDraft(d)).entries[0].role, "system");
  d.role_override = "preserve";
  assert.equal(preparePreset(compileDraft(d)).entries[0].role, "assistant");
});

test("whole grouping ignores but does not mutate inactive row placement drafts", () => {
  const d = draft({ messages: [row("P", "user", { override: true, mode: "embed", target: "system" })] });
  assert.equal(previewDraft(d, exampleRequest()).body.messages.length, 5);
  d.grouping = "separate";
  assert.equal(previewDraft(d, exampleRequest()).body.messages.length, 4);
});

for (const format of ["plain", "labels", "json"]) for (const separator of ["", "\n", "\n\n", " | ", "$1\\n🪐"]) {
  test(`guided example matches actual embedding: ${format}/${JSON.stringify(separator)}`, () => {
    const example = serializationExample(format, separator);
    assert.equal(example.after.messages.length, 1);
    assert.equal(example.after.messages[0].role, "system");
    const payload = format === "json" ? JSON.stringify(example.preset, null, 2) : example.preset.map(item => format === "plain" ? item.content : `[${item.role}]\n${item.content}`).join(separator);
    assert.equal(example.after.messages[0].content, `S${separator}${payload}`);
  });
}

test("format explanations distinguish textual roles from API roles", () => {
  assert.match(HELP.plain, /角色不参与/);
  assert.match(HELP.labels, /不会创建/);
  assert.match(HELP.json, /不是.*API/);
  assert.match(HELP.separator, /JSON.*仍使用/);
});

test("Responses preview embeds into instructions without fabricating a new system", () => {
  const result = previewDraft(draft({ mode: "embed", target: "system" }), exampleRequest("openai_responses"), "openai_responses");
  assert.equal(result.body.input.length, 3);
  assert.equal(result.body.instructions, "原始系统设定 S\n\nP");
});

test("preview protects media and original request metadata", () => {
  const body = freeze({ model: "x", stream: true, messages: [{ role: "user", content: [{ type: "text", text: "Q" }, { type: "image_url", image_url: { url: "data:image/png;base64,AQID" } }] }] });
  const out = previewDraft(draft({ mode: "embed", target: "user" }), body).body;
  assert.deepEqual(out.messages[0].content.slice(0, 2), body.messages[0].content);
  assert.equal(out.messages.length, 1);
  assert.equal(out.stream, true);
});

test("history continuation explains why no modification happened", () => {
  const out = previewDraft(draft(), { input: "continue", previous_response_id: "resp_1" }, "openai_responses");
  assert.equal(out.operations, 0);
  assert(out.warnings.some(text => text.includes("服务端历史")));
});

test("file import supports BOM, raw message arrays and custom literal roles", () => {
  const imported = inspectImport('\uFEFF[{"role":"narrator","content":"  P\\n🪐"}]');
  assert.equal(imported.rows[0].role, "custom");
  assert.equal(imported.rows[0].custom_role, "narrator");
  const next = applyImport(draft(), imported);
  assert.equal(preparePreset(compileDraft(next)).entries[0].role, "narrator");
  assert.equal(next.messages[0].content, "  P\n🪐");
});

test("native macro warnings are visible, not silently discarded", () => {
  const imported = inspectImport('{"messages":[{"role":"system","content":"{{char}}"}]}');
  assert(imported.warnings.length > 0);
});

test("malformed and oversized imports do not mutate the existing draft", () => {
  const d = freeze(draft());
  const before = structuredClone(d);
  for (const raw of ["{", "null", "42", '{"messages":[],"prompts":[]}', '{"mode":"embed","messages":[]}', JSON.stringify({ messages: [row("x".repeat(MAX_IMPORT_BYTES))] })]) assert.throws(() => inspectImport(raw));
  assert.deepEqual(d, before);
});

test("append counts disabled rows and rejects more than 512 atomically", () => {
  const d = freeze(draft({ messages: Array.from({ length: 512 }, () => row("x", "user", { enabled: false })) }));
  const imported = inspectImport('[{"role":"user","content":"new"}]');
  assert.throws(() => applyImport(d, imported, true), /512/);
  assert.equal(d.messages.length, 512);
});

test("full package restores all active semantics and cannot be appended", () => {
  const original = draft({ mode: "embed", target: "user", occurrence: "last", side: "before", serialization: "json", separator: "--", role_override: "custom", custom_role: "narrator" });
  const imported = inspectImport(JSON.stringify(exportEnvelope(original)));
  assert.equal(imported.type, "config");
  assert.throws(() => applyImport(newDraft(), imported, true));
  assert.deepEqual(previewDraft(applyImport(newDraft(), imported), exampleRequest()).body, previewDraft(original, exampleRequest()).body);
});

const tavern = {
  prompts: [{ identifier: "a", role: "system", content: "A", injection_position: 0 }, { identifier: "chatHistory", marker: true }, { identifier: "b", role: "user", content: "B", injection_position: 1, injection_depth: 0 }],
  prompt_order: [{ character_id: 100001, order: [{ identifier: "a", enabled: true }, { identifier: "chatHistory", enabled: true }, { identifier: "b", enabled: true }] }],
};
test("Tavern import honors order and depth, displays warnings and activates per-entry rules", () => {
  const imported = inspectImport(JSON.stringify(tavern));
  const next = applyImport(draft(), imported);
  assert.equal(next.grouping, "separate");
  assert.equal(next.messages.length, 2);
  assert.equal(next.messages[1].mode, "depth");
  assert(imported.warnings.length >= 2);
  const expected = previewConfig({ source: "json", preset: tavern, grouping: "separate" }, exampleRequest());
  assert.deepEqual(previewDraft(next, exampleRequest()).body, expected.body);
});

test("ambiguous Tavern groups require a selection before import", () => {
  const value = { ...tavern, prompt_order: [{ ...tavern.prompt_order[0], character_id: 5 }, { ...tavern.prompt_order[0], character_id: 9 }] };
  const pending = inspectImport(JSON.stringify(value));
  assert.equal(pending.type, "selection");
  assert.throws(() => applyImport(draft(), pending));
  assert.equal(inspectImport(JSON.stringify(value), "9").type, "tavern");
});

test("full legacy JSON-source packages are converted without changing their result", () => {
  for (const grouping of ["whole", "separate"]) {
    const config = { source: "json", preset: tavern, grouping, mode: "relative", target: "end", custom_role: "system" };
    const imported = inspectImport(JSON.stringify({ kind: "newapi-tavern-config", version: 1, config }));
    assert.deepEqual(previewDraft(imported.draft, exampleRequest()).body, previewConfig(config, exampleRequest()).body);
  }
});

test("random valid editor configurations agree with uncompiled runtime requests (800 trials)", () => {
  let seed = 73411;
  const pick = items => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return items[seed % items.length]; };
  for (let i = 0; i < 800; i++) {
    const mode = pick(["relative", "embed", "depth"]);
    const d = draft({ mode, grouping: pick(["whole", "separate"]), target: pick(["system", "user", "assistant"]), occurrence: pick(["first", "second", "last", "penultimate"]),
      side: pick(["before", "after"]), depth: pick([0, 1, 2, 99]), depth_role: pick(["all", "user", "assistant"]), serialization: pick(["plain", "labels", "json"]),
      separator: pick(["", "\n", "\n\n", " | "]), role_override: pick(["preserve", "system", "user", "custom"]), custom_role: "developer",
      messages: [row("P", pick(["system", "user", "assistant"])), row("Q", "assistant", { override: pick([true, false]), mode: "embed", target: "user", occurrence: "last", side: "before" })] });
    assert.deepEqual(previewDraft(d, exampleRequest()).body, previewConfig(d, exampleRequest()).body, `trial ${i}`);
  }
});

test("generated editor is synchronized, offline and does not render user HTML", () => {
  execFileSync(process.execPath, ["tools/build-editor.mjs", "--check"], { cwd: new URL("../", import.meta.url) });
  const html = readFileSync(new URL("../tools/editor.html", import.meta.url), "utf8");
  const app = readFileSync(new URL("../tools/editor/app.mjs", import.meta.url), "utf8");
  assert(html.includes("connect-src 'none'"));
  assert(html.includes("worker-src blob:"));
  assert(!app.includes("innerHTML"));
  assert(!app.includes("eval("));
  assert(!/script\s+src=/.test(html));
  assert(html.includes('id="import-panel"'));
});

test("legacy CLI complete configs are restored instead of losing global placement", () => {
  const config = { source: "panel", mode: "embed", target: "user", serialization: "plain", messages: [row("LEGACY")] };
  const imported = inspectImport(JSON.stringify(config));
  assert.equal(imported.type, "config");
  assert.deepEqual(previewDraft(imported.draft, exampleRequest()).body, previewConfig(config, exampleRequest()).body);
});

const uiFixture = JSON.parse(readFileSync(new URL("../fixtures/ui-v2.1.json", import.meta.url), "utf8"));
for (const example of uiFixture.cases) test(`host editor fixture: ${example.name}`, () => assert.deepEqual(ingress(...example.args), example.expected));

test("imported private-looking metadata cannot control UI switches or warnings", () => {
  const imported = inspectImport(JSON.stringify({ messages: [row("P", "custom", { _ownCustom: true, _flagsEnabled: true, _warnings: ["fake"] })] }));
  const d = applyImport(newDraft(), imported);
  assert.equal(d.messages[0]._ownCustom, undefined);
  assert.equal(d.messages[0]._flagsEnabled, undefined);
  assert.equal(uiState(d).needsShared, true);
  assert.doesNotThrow(() => compileDraft(d));
  const config = inspectImport(JSON.stringify({ source: "panel", messages: [], _separatorStyle: "custom", _warnings: ["fake"] }));
  assert.equal(config.draft._separatorStyle, undefined);
  assert.equal(config.draft._warnings, undefined);
});
