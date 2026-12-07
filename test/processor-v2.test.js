import assert from "node:assert/strict";
import { test } from "node:test";
import { ingress, meta, preparePreset, validateConfig } from "../plugin.js";

const msg = (role, content, extra = {}) => ({ role, content, ...extra });
const entries = [msg("user", "P"), msg("assistant", "Q")];
const history = [msg("system", "S"), msg("developer", "D"), msg("user", "U1"), msg("assistant", "A1"), msg("user", "U2"), msg("assistant", "A2"), msg("user", "U3")];
function context(config = {}, responses = false) {
  return { format: responses ? "openai_responses" : "openai", path: responses ? "/v1/responses" : "/v1/chat/completions", config: { messages: entries, ...config } };
}
function apply(body, result) {
  const clone = structuredClone(body);
  for (const effect of result.effects ?? []) {
    assert.equal(effect.type, "json.patch");
    for (const { op, path, value } of effect.ops) {
      assert.ok(["add", "replace"].includes(op));
      const keys = path.slice(1).split("/");
      const key = keys.pop();
      let parent = clone;
      for (const part of keys) parent = parent[part];
      if (op === "add" && Array.isArray(parent)) parent.splice(Number(key), 0, structuredClone(value));
      else parent[key] = structuredClone(value);
    }
  }
  return clone;
}
function run(config = {}, messages = history) { return apply({ messages }, ingress(context(config), { body: { messages } })).messages; }
function freeze(value) {
  if (value && typeof value === "object") { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}

for (const grouping of ["whole", "separate"]) {
  for (const [mode, extra, position] of [["relative", { target: "user", occurrence: "last", side: "before" }, 6], ["depth", { depth: 1 }, 6]]) {
    test(`${mode}/${grouping} keeps a role-preserving block`, () => {
      assert.deepEqual(run({ grouping, mode, ...extra }), [...history.slice(0, position), ...entries, ...history.slice(position)]);
    });
  }
  test(`embed/${grouping} never creates a new message`, () => {
    const output = run({ grouping, mode: "embed", target: "system", serialization: "plain" });
    assert.equal(output.length, history.length);
    assert.deepEqual(output[0], msg("system", "S\n\nP\n\nQ"));
    assert.deepEqual(output.slice(1), history.slice(1));
  });
}
for (const [occurrence, index] of [["first", 2], ["second", 4], ["last", 6], ["penultimate", 4]]) {
  for (const side of ["before", "after"]) {
    for (const mode of ["relative", "embed"]) {
      test(`${mode} ${side} ${occurrence} user`, () => {
        const config = { mode, target: "user", occurrence, side, serialization: "plain" };
        const output = run(config);
        if (mode === "relative") {
          const gap = index + (side === "after" ? 1 : 0);
          assert.deepEqual(output, [...history.slice(0, gap), ...entries, ...history.slice(gap)]);
        } else {
          const expected = structuredClone(history);
          expected[index].content = side === "before" ? `P\n\nQ\n\n${history[index].content}` : `${history[index].content}\n\nP\n\nQ`;
          assert.deepEqual(output, expected);
        }
      });
    }
  }
}
for (const role of ["system", "user", "assistant", "developer", "narrator"]) {
  test(`injection and target roles are independent: ${role}`, () => {
    const config = { messages: [msg("custom", "X")], custom_role: role, target: "custom", target_role: "narrator", side: "before" };
    assert.deepEqual(run(config, [msg("narrator", "N")]), [msg(role, "X"), msg("narrator", "N")]);
  });
}
for (const role_override of ["system", "user", "assistant", "custom"]) {
  test(`whole role override ${role_override}`, () => {
    const output = run({ role_override, custom_role: "developer" }, []);
    assert.deepEqual(output, entries.map(entry => ({ ...entry, role: role_override === "custom" ? "developer" : role_override })));
  });
}
test("legacy defaults preserve leading system/developer and exact text", () => {
  const saved = [msg("user", "  中文\n🪐\t"), msg("custom", "{{raw}}")];
  assert.deepEqual(run({ messages: saved, custom_role: "developer" }), [...history.slice(0, 2), saved[0], msg("developer", "{{raw}}"), ...history.slice(2)]);
});
test("whole placement ignores per-entry overrides; separate uses original anchors", () => {
  const messages = [
    msg("user", "P", { override: true, target: "user", occurrence: "first", side: "before" }),
    msg("assistant", "Q", { override: true, target: "user", occurrence: "second", side: "before" }),
  ];
  assert.deepEqual(run({ messages }).slice(2, 4), entries);
  assert.deepEqual(run({ messages, grouping: "separate" }), [history[0], history[1], entries[0], history[2], history[3], entries[1], ...history.slice(4)]);
});
test("separate mixed edits do not retarget text introduced by earlier entries", () => {
  const messages = [
    msg("system", "needle", { override: true, mode: "embed", target: "user", side: "before" }),
    msg("user", "BAD", { override: true, target: "regex", pattern: "needle", missing: "skip" }),
    msg("assistant", "Q", { override: true, target: "user", side: "before" }),
  ];
  assert.deepEqual(run({ grouping: "separate", serialization: "plain", messages }, [msg("user", "original")]), [msg("assistant", "Q"), msg("user", "needle\n\noriginal")]);
});
for (const [serialization, payload] of [["plain", "P\n\nQ"], ["labels", "[user]\nP\n\n[assistant]\nQ"], ["json", JSON.stringify(entries, null, 2)]]) {
  test(`whole embedding serializes ${serialization} without changing the target role`, () => {
    assert.deepEqual(run({ mode: "embed", target: "system", serialization }, [msg("system", "original", { name: "x", cache_control: { type: "ephemeral" } })]), [msg("system", `original\n\n${payload}`, { name: "x", cache_control: { type: "ephemeral" } })]);
  });
}
for (const mode of ["relative", "embed"]) {
  test(`${mode}: absent second/penultimate anchors never manufacture system messages`, () => {
    for (const occurrence of ["second", "penultimate"]) {
      const config = { mode, target: "system", occurrence };
      assert.deepEqual(run(config, [msg("system", "S")]), [msg("system", "S")]);
      assert.throws(() => run({ ...config, missing: "error" }, [msg("system", "S")]), /No target/);
    }
  });
}
for (const [depth, depth_role, gap] of [[0, "all", 7], [1, "all", 6], [2, "all", 5], [2, "user", 4], [1, "assistant", 5], [99, "all", 2], [99, "user", 2]]) {
  test(`depth ${depth}/${depth_role} -> original gap ${gap}`, () => {
    assert.deepEqual(run({ mode: "depth", depth, depth_role }), [...history.slice(0, gap), ...entries, ...history.slice(gap)]);
  });
}
test("custom depth counts only requested role, not injected roles", () => {
  const messages = [msg("system", "S"), msg("narrator", "N1"), msg("user", "U"), msg("narrator", "N2")];
  assert.deepEqual(run({ mode: "depth", depth: 2, depth_role: "custom", target_role: "narrator" }, messages), [messages[0], ...entries, ...messages.slice(1)]);
});
for (const [target, side, gap] of [["start", "after", 0], ["head", "before", 0], ["head", "after", 2], ["end", "before", 7]]) {
  test(`${target}/${side} insertion`, () => assert.deepEqual(run({ target, side }), [...history.slice(0, gap), ...entries, ...history.slice(gap)]));
}
for (const mode of ["relative", "embed"]) {
  for (const side of ["before", "after"]) {
    test(`regex ${mode}/${side} targets selected original matching message`, () => {
      const config = { mode, side, target: "regex", pattern: "u[12]", flags: "i", occurrence: "last", serialization: "plain" };
      const output = run(config);
      if (mode === "relative") {
        const gap = side === "before" ? 4 : 5;
        assert.deepEqual(output, [...history.slice(0, gap), ...entries, ...history.slice(gap)]);
      } else assert.equal(output[4].content, side === "before" ? "P\n\nQ\n\nU2" : "U2\n\nP\n\nQ");
    });
  }
}
test("regex substring embedding treats $ and backslashes literally", () => {
  const output = run({ mode: "embed", target: "regex", pattern: "TARGET", match_location: "match", side: "before", serialization: "plain", separator: "|", messages: [msg("user", "$&\\1")] }, [msg("user", "a TARGET b TARGET")]);
  assert.equal(output[0].content, "a $&\\1|TARGET b TARGET");
});
test("zero-width Unicode regex preserves surrogate pairs", () => {
  assert.equal(run({ mode: "embed", target: "regex", pattern: "(?=🪐)", flags: "u", match_location: "match", side: "before", serialization: "plain", separator: "", messages: [msg("user", "X")] }, [msg("user", "中文🪐尾")])[0].content, "中文X🪐尾");
});
test("regex scans text parts independently, not media, tools or their concatenation", () => {
  const messages = [msg("user", [{ type: "text", text: "ab" }, { type: "image_url", image_url: { url: "SECRET" } }, { type: "text", text: "cd" }]), msg("tool", "SECRET", { tool_call_id: "x" })];
  for (const pattern of ["SECRET", "abcd"]) assert.deepEqual(run({ target: "regex", pattern }, messages), messages);
});
test("regex role filtering and duplicate matches select messages rather than match count", () => {
  const messages = [msg("system", "x x"), msg("user", "x x"), msg("user", "x")];
  assert.deepEqual(run({ target: "regex", pattern: "x", regex_role: "user", occurrence: "second", side: "after" }, messages), [...messages, ...entries]);
});
test("invalid regex and incompatible embedding targets fail on save", () => {
  for (const config of [{ target: "regex", pattern: "[" }, { target: "regex", pattern: "" }, { target: "regex", pattern: "x", flags: "g" }, { target: "regex", pattern: "x", flags: "ii" }, { mode: "embed" }, { mode: "embed", target: "end" }]) {
    assert.throws(() => validateConfig({ ...config, messages: entries }));
  }
});
test("multipart embeddings patch only new text parts and preserve real media", () => {
  const body = { model: "m", stream: true, prompt_cache_key: "same", messages: [msg("system", [{ type: "text", text: "S", cache_control: { type: "ephemeral" } }, { type: "image_url", image_url: { url: "data:image/png;base64,REAL" } }], { name: "sys" })] };
  const view = structuredClone(body);
  view.messages[0].content[1].image_url.url = "[media:0]";
  const result = ingress(context({ mode: "embed", target: "system", serialization: "plain" }), { body: view });
  assert.deepEqual(result.effects[0].ops, [{ op: "add", path: "/messages/0/content/2", value: { type: "text", text: "\n\nP\n\nQ" } }]);
  const output = apply(body, result);
  assert.deepEqual(output.messages[0].content.slice(0, 2), body.messages[0].content);
  assert.equal(output.messages[0].name, "sys");
  assert.equal(output.prompt_cache_key, "same");
});
test("mixed string-leaf, multipart and outer-array edits apply in safe order", () => {
  const messages = [
    msg("user", "X", { override: true, mode: "embed", target: "regex", pattern: "old", match_location: "match", side: "before" }),
    msg("user", "Y", { override: true, mode: "embed", target: "user", side: "before" }),
    msg("system", "Z", { override: true, target: "start" }),
  ];
  const original = [msg("user", [{ type: "text", text: "old" }, { type: "image_url", image_url: { url: "REAL" } }])];
  const output = run({ grouping: "separate", serialization: "plain", messages }, original);
  assert.deepEqual(output, [msg("system", "Z"), msg("user", [{ type: "text", text: "Y\n\n" }, { type: "text", text: "X\n\nold" }, original[0].content[1]])]);
});
test("null/missing/empty string content can be embedded without losing tool metadata", () => {
  for (const original of [msg("assistant", null, { tool_calls: [] }), { role: "assistant", tool_calls: [] }, msg("assistant", "", { tool_calls: [] })]) {
    assert.deepEqual(run({ mode: "embed", target: "assistant", grouping: "separate", serialization: "plain" }, [original]), [{ ...original, content: "P\n\nQ" }]);
  }
});
test("empty multipart target retains separators between separate embeddings", () => {
  const output = run({ mode: "embed", target: "user", grouping: "separate", serialization: "plain" }, [msg("user", [])]);
  assert.equal(output[0].content.map(part => part.text).join(""), "P\n\nQ");
});
for (const protocol of ["chat", "responses"]) {
  test(`${protocol} tool transaction cannot be split by relative or depth injection`, () => {
    const call = protocol === "chat" ? msg("assistant", null, { tool_calls: [{ id: "a", type: "function", function: { name: "f", arguments: "{}" } }, { id: "b", type: "function", function: { name: "g", arguments: "{}" } }] }) : { type: "function_call", call_id: "a", name: "f", arguments: "{}" };
    const result = protocol === "chat" ? msg("tool", "R", { tool_call_id: "a" }) : { type: "function_call_output", call_id: "a", output: "R" };
    const messages = [msg("user", "U"), call, msg("assistant", "intermediate"), result, ...(protocol === "chat" ? [msg("tool", "R2", { tool_call_id: "b" })] : []), msg("user", "next")];
    const field = protocol === "chat" ? "messages" : "input";
    for (const config of [{ target: "assistant", occurrence: "first", side: "after" }, { mode: "depth", depth: 2 }]) {
      const body = { [field]: messages };
      const output = apply(body, ingress(context(config, protocol === "responses"), { body }))[field];
      const gap = config.mode === "depth" ? 1 : messages.length - 1;
      assert.deepEqual(output, [...messages.slice(0, gap), ...entries, ...messages.slice(gap)]);
    }
  });
}
test("Responses instructions embedding does not create input system messages", () => {
  for (const input of ["U", [msg("user", "U")]]) {
    const body = { instructions: "S", input, tools: [{ type: "function", name: "f" }], store: true };
    const result = ingress(context({ mode: "embed", target: "system", serialization: "plain" }, true), { body });
    assert.deepEqual(result.effects[0].ops, [{ op: "replace", path: "/instructions", value: "S\n\nP\n\nQ" }]);
    assert.deepEqual(apply(body, result), { ...body, instructions: "S\n\nP\n\nQ" });
  }
});
test("Responses instructions participates in system occurrence ordering", () => {
  const body = { instructions: "S", input: [msg("system", "S2"), msg("user", "U")] };
  const result = ingress(context({ mode: "embed", target: "system", occurrence: "second", serialization: "plain" }, true), { body });
  assert.deepEqual(apply(body, result), { ...body, input: [msg("system", "S2\n\nP\n\nQ"), body.input[1]] });
  assert.throws(() => ingress(context({ target: "system", side: "before" }, true), { body }), /Cannot insert before Responses instructions/);
  const after = ingress(context({ target: "system", side: "after" }, true), { body });
  assert.deepEqual(apply(body, after).input, [...entries, ...body.input]);
});
test("Responses string normalization preserves exact text and only happens when needed", () => {
  const body = { input: "  中文\n🪐\t", instructions: "S" };
  assert.deepEqual(apply(body, ingress(context({}, true), { body })), { ...body, input: [...entries, msg("user", body.input)] });
  assert.deepEqual(ingress(context({ target: "assistant" }, true), { body }), { action: "continue" });
  const output = apply(body, ingress(context({ mode: "embed", target: "user", serialization: "plain" }, true), { body }));
  assert.deepEqual(output.input, [msg("user", `${body.input}\n\nP\n\nQ`)]);
});
test("Responses retains output annotations at boundaries but refuses interior edits", () => {
  const original = { type: "message", id: "msg_1", role: "assistant", phase: "final_answer", content: [{ type: "output_text", text: "answer", annotations: [{ type: "url_citation", start_index: 0, end_index: 6, url: "https://example.com", title: "x" }] }] };
  const body = { input: [original] };
  const result = ingress(context({ mode: "embed", target: "assistant", serialization: "plain" }, true), { body });
  const output = apply(body, result).input[0];
  assert.deepEqual(output.content, [...original.content, { type: "output_text", text: "\n\nP\n\nQ", annotations: [] }]);
  assert.equal(output.phase, "final_answer");
  assert.throws(() => ingress(context({ mode: "embed", target: "regex", pattern: "answer", match_location: "match" }, true), { body }), /annotated/);
});
test("eligibility and server-history guards remain no-ops", () => {
  const body = { messages: history, input: "U" };
  for (const [ctx, req] of [
    [{ ...context(), channel: { id: 1 } }, { body }],
    [context(), { body, form: true }],
    [{ ...context(), path: "/v1/completions" }, { body }],
    [{ ...context(), format: "claude" }, { body }],
    [{ ...context({}, true), path: "/v1/responses/compact" }, { body }],
    ...[{ previous_response_id: "r" }, { conversation: "c" }, { conversation: { id: "c" } }].map(extra => [context({}, true), { body: { ...body, ...extra } }]),
  ]) assert.deepEqual(ingress(ctx, req), { action: "continue" });
});
test("unsupported bodies stay with the host", () => {
  for (const body of [null, {}, { messages: "wrong" }, { messages: null }]) assert.deepEqual(ingress(context(), { body }), { action: "continue" });
});
test("empty and disabled presets are no-ops, independent of other instances", () => {
  assert.deepEqual(run({ messages: [] }), history);
  assert.deepEqual(run({ messages: [msg("user", "X", { enabled: false })] }), history);
  assert.deepEqual(run({ messages: [msg("custom", "X", { custom_role: "narrator" })], custom_role: "system" }, []), [msg("narrator", "X")]);
  assert.deepEqual(run({ messages: [msg("custom", "X")], custom_role: "system" }, []), [msg("system", "X")]);
});
test("all modes preserve frozen inputs and deterministic results", () => {
  for (const config of [{}, { mode: "depth", depth: 2 }, { mode: "embed", target: "system" }, { mode: "embed", target: "regex", pattern: "U", match_location: "match" }]) {
    const ctx = freeze(context(config));
    const req = freeze({ body: { messages: structuredClone(history) } });
    const before = structuredClone({ ctx, req });
    assert.deepEqual(ingress(ctx, req), ingress(ctx, req));
    assert.deepEqual({ ctx, req }, before);
  }
});

const st = {
  prompts: [
    { identifier: "main", role: "system", content: "main" },
    { identifier: "off", role: "user", content: "disabled" },
    { identifier: "chatHistory", marker: true },
    { identifier: "post", role: "assistant", content: "post" },
    { identifier: "depth", role: "system", content: "depth", injection_position: 1, injection_depth: 1, injection_order: 5 },
    { identifier: "unlisted", role: "system", content: "unlisted" },
  ],
  prompt_order: [{ character_id: 100001, order: [{ identifier: "main", enabled: true }, { identifier: "off", enabled: false }, { identifier: "chatHistory", enabled: true }, { identifier: "post", enabled: true }, { identifier: "depth", enabled: true }] }],
};
test("native JSON source replaces, rather than doubles, panel entries", () => {
  assert.deepEqual(run({ source: "json", preset: { version: 2, name: "native", messages: [msg("system", "native")] } }, []), [msg("system", "native")]);
});
test("native JSON per-entry placements remain editable with the same contract", () => {
  const config = { source: "json", grouping: "separate", serialization: "plain", preset: { version: 2, messages: [msg("user", "X", { override: true, mode: "embed", target: "system", side: "before" })] } };
  assert.deepEqual(run(config, [msg("system", "S")]), [msg("system", "X\n\nS")]);
});
test("Tavern import respects order, disabled entries, unlisted prompts and whole override", () => {
  assert.deepEqual(run({ source: "json", preset: st }, []), [msg("system", "main"), msg("assistant", "post"), msg("system", "depth")]);
  const report = preparePreset({ source: "json", preset: st });
  assert.ok(report.warnings.some(warning => warning.includes("markers")));
});
test("Tavern separate import locates before/after history and depth", () => {
  assert.deepEqual(run({ source: "json", preset: st, grouping: "separate" }, [msg("system", "S"), msg("user", "U")]), [msg("system", "S"), msg("system", "main"), msg("system", "depth"), msg("user", "U"), msg("assistant", "post")]);
});
test("Tavern same-depth priority is role then order, with stable ties", () => {
  const prompts = [["s", "system", 1], ["u2", "user", 20], ["a", "assistant", 0], ["u1", "user", 10], ["tie", "user", 10]].map(([identifier, role, injection_order]) => ({ identifier, role, content: identifier, injection_position: 1, injection_depth: 0, injection_order }));
  const output = run({ source: "json", preset: { prompts }, grouping: "separate" }, []);
  assert.deepEqual(output.map(entry => entry.content), ["u1", "tie", "u2", "a", "s"]);
});
test("Tavern order selection refuses ambiguity and duplicate IDs", () => {
  const preset = { ...st, prompt_order: [{ character_id: 1, order: st.prompt_order[0].order }, { character_id: 2, order: [] }] };
  assert.throws(() => preparePreset({ source: "json", preset }), /order_id/);
  assert.equal(preparePreset({ source: "json", preset, order_id: "2" }).entries.length, 0);
  const duplicate = structuredClone(st); duplicate.prompts.push(duplicate.prompts[0]);
  assert.throws(() => preparePreset({ source: "json", preset: duplicate }), /Duplicate prompt/);
  const badRef = structuredClone(st); badRef.prompt_order[0].order.push({ identifier: "missing", enabled: true });
  assert.throws(() => preparePreset({ source: "json", preset: badRef }), /Unknown prompt/);
});
test("Tavern macros are reported, and trigger-specific prompts cannot silently broaden", () => {
  const preset = { prompts: [{ identifier: "p", role: "system", content: "{{char}}" }] };
  assert.ok(preparePreset({ source: "json", preset }).warnings.some(warning => warning.includes("macros")));
  preset.prompts[0].injection_trigger = ["normal"];
  assert.throws(() => preparePreset({ source: "json", preset }), /generation triggers/);
});
for (const preset of [null, [], {}, { version: 99, messages: [] }, { messages: [], prompts: [] }, { messages: "bad" }, { messages: [{}] }, { messages: [msg("", "x")] }, { messages: [msg("user", null)] }, { messages: [msg("user", "x", { enabled: "false" })] }, { prompts: [{ identifier: "p", content: "x", injection_position: 9 }] }]) {
  test(`invalid import ${JSON.stringify(preset)}`, () => assert.throws(() => preparePreset({ source: "json", preset })));
}
test("native imported data cannot alter prototypes or leak editor fields upstream", () => {
  const preset = JSON.parse('{"messages":[{"role":"user","content":"X","name":"SECRET","__proto__":{"polluted":true}}]}');
  assert.deepEqual(run({ source: "json", preset }, []), [msg("user", "X")]);
  assert.equal({}.polluted, undefined);
});
test("panel schema exposes all placement controls at supported nesting depth", () => {
  const props = meta.configSchema.properties;
  for (const name of ["mode", "target", "occurrence", "side", "depth", "depth_role", "target_role", "pattern", "flags", "regex_role", "match_location", "missing"]) {
    assert.ok(props[name]);
    assert.ok(props.messages.items.properties[name]);
  }
  assert.ok(props.messages.items.properties.role.enum.includes("system"));
  assert.equal(props.preset.format, "json");
  function walk(field, depth) {
    assert.ok(depth <= 4, `Schema depth ${depth}`);
    if (field.items) walk(field.items, depth + 1);
    for (const child of Object.values(field.properties ?? {})) walk(child, depth + 1);
  }
  walk(meta.configSchema, 0);
});
test("schema-default expansion does not change legacy behavior", () => {
  function fill(schema, value) {
    value ??= schema.default;
    if (schema.type === "object" && schema.properties) return Object.fromEntries(Object.entries(schema.properties).flatMap(([key, field]) => {
      const child = fill(field, value?.[key]); return child === undefined ? [] : [[key, child]];
    }));
    if (schema.type === "array" && Array.isArray(value)) return value.map(item => fill(schema.items, item));
    return value;
  }
  const config = { messages: entries };
  assert.deepEqual(run(fill(meta.configSchema, config)), run(config));
});
test("randomized placements preserve every original object and original user numbering (400 trials)", () => {
  let seed = 20261208;
  const random = n => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
  const occurrences = ["first", "second", "last", "penultimate"];
  for (let trial = 0; trial < 400; trial++) {
    const original = [msg("system", `S${trial}`), ...Array.from({ length: random(20) }, (_, i) => msg(["user", "assistant", "narrator"][random(3)], `original:${trial}:${i}`, { tag: i }))];
    const occurrence = occurrences[random(4)];
    const side = random(2) ? "before" : "after";
    const userIndices = original.map((item, i) => item.role === "user" ? i : -1).filter(i => i >= 0);
    const k = { first: 0, second: 1, last: userIndices.length - 1, penultimate: userIndices.length - 2 }[occurrence];
    const index = userIndices[k];
    const expected = structuredClone(original);
    if (index !== undefined) expected.splice(index + (side === "after" ? 1 : 0), 0, ...entries);
    assert.deepEqual(run({ target: "user", occurrence, side, grouping: random(2) ? "whole" : "separate" }, original), expected, `trial ${trial}`);
  }
});

test("legacy Chat function_call and named result stay adjacent", () => {
  const messages = [msg("assistant", null, { function_call: { name: "f", arguments: "{}" } }), msg("function", "R", { name: "f" }), msg("user", "U")];
  assert.deepEqual(run({ target: "assistant", side: "after" }, messages), [...messages.slice(0, 2), ...entries, messages[2]]);
});
test("empty Responses output messages get output_text, not input_text", () => {
  const body = { input: [{ role: "assistant", type: "message", id: "m", status: "completed", content: [] }] };
  const output = apply(body, ingress(context({ mode: "embed", target: "assistant", serialization: "plain" }, true), { body }));
  assert.deepEqual(output.input[0].content, [{ type: "output_text", text: "P\n\nQ", annotations: [] }]);
});
test("512 separate entries retain order on the same insertion/embedding boundary", () => {
  const messages = Array.from({ length: 512 }, (_, i) => msg("user", String(i)));
  assert.deepEqual(run({ messages, grouping: "separate" }, []), messages);
  assert.equal(run({ messages, grouping: "separate", mode: "embed", target: "user", serialization: "plain", separator: "|" }, [msg("user", "")])[0].content, messages.map(m => m.content).join("|"));
  assert.throws(() => preparePreset({ messages: [...messages, msg("user", "overflow")] }), /512/);
});
test("native metadata cannot opt into the private Tavern ordering algorithm", () => {
  const messages = [msg("user", "A", { override: true, mode: "depth", depth: 0, _tavernPriority: 2 }), msg("user", "B", { override: true, mode: "depth", depth: 0, _tavernPriority: 1 })];
  assert.deepEqual(run({ source: "json", grouping: "separate", preset: { messages } }, []).map(m => m.content), ["A", "B"]);
});
test("Tavern invalid enable flags and trigger containers are rejected", () => {
  const a = structuredClone(st); a.prompt_order[0].order[0].enabled = "false";
  assert.throws(() => preparePreset({ source: "json", preset: a }), /boolean/);
  const b = structuredClone(st); b.prompts[0].injection_trigger = {};
  assert.throws(() => preparePreset({ source: "json", preset: b }), /injection_trigger/);
});
test("multiple substring edits are anchored to the original text, not prior inserted text", () => {
  const messages = [
    msg("user", "X", { override: true, mode: "embed", target: "regex", pattern: "B", side: "after", match_location: "match" }),
    msg("user", "Y", { override: true, mode: "embed", target: "regex", pattern: "A", side: "before", match_location: "match" }),
    msg("user", "Z", { override: true, mode: "embed", target: "regex", pattern: "B", side: "after", match_location: "match" }),
  ];
  assert.equal(run({ messages, grouping: "separate", serialization: "plain", separator: "|" }, [msg("user", "AB")])[0].content, "Y|AB|X|Z");
});
