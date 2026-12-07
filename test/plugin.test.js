import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ingress } from "../plugin.js";

const preset = [
  { role: "user", content: "  请先给出结论，再解释推导。\n" },
  { role: "assistant", content: "好的，我会说明推导步骤。" },
];

const fixture = JSON.parse(readFileSync(new URL("../fixtures/ingress.json", import.meta.url), "utf8"));
for (const example of fixture.cases) {
  test(`fixture: ${example.name}`, () => {
    assert.deepEqual(ingress(...example.args), example.expected);
  });
}

function context(format = "openai", messages = preset) {
  return {
    stage: "ingress",
    format,
    path: format === "openai" ? "/v1/chat/completions" : "/v1/responses",
    model: "example-model",
    group: "academic",
    attempt: 0,
    instance: { id: "academic", name: "学术讨论" },
    config: { messages },
  };
}

// Apply just the RFC 6902 operations used here to the real, unsanitized body.
function apply(body, result) {
  const output = structuredClone(body);
  for (const effect of result.effects ?? []) {
    assert.equal(effect.type, "json.patch");
    for (const { op, path, value } of effect.ops) {
      const [, field, index] = path.split("/");
      if (op === "add") {
        output[field].splice(Number(index), 0, structuredClone(value));
      } else {
        assert.equal(op, "replace");
        assert.equal(path, "/input");
        output.input = structuredClone(value);
      }
    }
  }
  return output;
}

function freeze(value) {
  if (value && typeof value === "object") {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}

test("Chat inserts after the leading instructions and preserves the real media and tool history", () => {
  const body = {
    model: "example-model",
    stream: true,
    stream_options: { include_usage: true },
    prompt_cache_key: "academic-session",
    prompt_cache_retention: "24h",
    tools: [{ type: "function", function: { name: "lookup", parameters: { type: "object" } } }],
    messages: [
      { role: "system", content: "系统设定", cache_control: { type: "ephemeral" } },
      { role: "developer", content: "开发者设定" },
      { role: "user", content: [
        { type: "text", text: "请解释这张图" },
        { type: "image_url", image_url: { url: "data:image/png;base64,AQID" } },
      ] },
      { role: "assistant", content: null, tool_calls: [
        { id: "call_1", type: "function", function: { name: "lookup", arguments: "{}" } },
      ] },
      { role: "tool", tool_call_id: "call_1", content: "结果" },
      { role: "developer", content: "后续设定保持原位" },
    ],
  };
  const view = structuredClone(body);
  view.messages[2].content[1].image_url.url = "[media:0]";
  const request = freeze({ body: view, media: [{ index: 0, path: "/messages/2/content/1/image_url/url" }] });
  const ctx = freeze(context());
  const before = structuredClone({ ctx, request });
  const result = ingress(ctx, request);

  assert.deepEqual(apply(body, result), {
    ...body,
    messages: [...body.messages.slice(0, 2), ...preset, ...body.messages.slice(2)],
  });
  assert.deepEqual({ ctx, request }, before);
});

test("Responses array preserves reasoning, tools, assistant phase, media and request options", () => {
  const body = {
    model: "example-model",
    instructions: "原始 instructions",
    stream: true,
    store: true,
    prompt_cache_key: "response-session",
    prompt_cache_retention: "24h",
    text: { format: { type: "json_object" } },
    tools: [{ type: "function", name: "lookup", parameters: { type: "object" } }],
    input: [
      { role: "system", content: "系统设定" },
      { role: "developer", content: "开发者设定" },
      { role: "user", content: [
        { type: "input_text", text: "问题", cache_control: { type: "ephemeral" } },
        { type: "input_image", image_url: "data:image/png;base64,AQID" },
      ] },
      { type: "reasoning", id: "rs_1", summary: [], encrypted_content: "encrypted-reasoning" },
      { type: "function_call", id: "fc_1", call_id: "call_1", name: "lookup", arguments: "{}" },
      { type: "function_call_output", call_id: "call_1", output: "结果" },
      { type: "message", id: "msg_1", role: "assistant", phase: "final_answer", content: [
        { type: "output_text", text: "先前回答", annotations: [] },
      ] },
    ],
  };
  const view = structuredClone(body);
  view.input[2].content[1].image_url = "[media:0]";
  const req = freeze({ body: view, media: [{ index: 0, path: "/input/2/content/1/image_url" }] });
  const ctx = freeze(context("openai_responses"));
  const before = structuredClone({ ctx, req });

  assert.deepEqual(apply(body, ingress(ctx, req)), {
    ...body,
    input: [...body.input.slice(0, 2), ...preset, ...body.input.slice(2)],
  });
  assert.deepEqual({ ctx, req }, before);
});

test("Responses string becomes a user message without changing its text", () => {
  const body = { model: "example-model", instructions: "保留", input: "  中文 \n🪐\n\t" };
  assert.deepEqual(apply(body, ingress(context("openai_responses"), { body })), {
    ...body,
    input: [...preset, { role: "user", content: body.input }],
  });
});

test("Responses history references reuse server-side context without another insertion", () => {
  for (const history of [
    { previous_response_id: "resp_previous" },
    { conversation: "conv_existing" },
    { conversation: { id: "conv_existing" } },
  ]) {
    const body = { model: "example-model", input: "下一轮", ...history };
    assert.deepEqual(ingress(context("openai_responses"), { body }), { action: "continue" });
  }
});

test("Only early JSON ingress for the exact Chat and Responses endpoints is processed", () => {
  const body = { messages: [{ role: "user", content: "问题" }], input: "问题" };
  const cases = [
    [context(), { body, form: true }],
    [{ ...context(), channel: { id: 1, type: 1 } }, { body }],
    [{ ...context(), path: "/v1/completions" }, { body }],
    [{ ...context(), path: "/v1/moderations" }, { body }],
    [{ ...context(), format: "claude" }, { body }],
    [{ ...context("openai_responses"), path: "/v1/responses/compact" }, { body }],
    [{ ...context("openai_responses"), path: "/v1/realtime" }, { body }],
    [{ ...context("openai_responses"), format: "openai" }, { body }],
    [context("openai", []), { body }],
    [context("openai_responses", []), { body }],
  ];
  for (const [ctx, req] of cases) {
    assert.deepEqual(ingress(ctx, req), { action: "continue" }, JSON.stringify(ctx));
  }
});

test("Missing or unsupported message containers remain for the host to handle", () => {
  for (const [format, body] of [
    ["openai", {}],
    ["openai", { messages: "not an array" }],
    ["openai", null],
    ["openai_responses", { instructions: "没有 input" }],
    ["openai_responses", { input: { unsupported: true } }],
    ["openai_responses", null],
  ]) {
    let result;
    assert.doesNotThrow(() => { result = ingress(context(format), { body }); });
    assert.deepEqual(result, { action: "continue" });
  }
});

test("An explicit empty array with null history references starts a preinjected context", () => {
  for (const format of ["openai", "openai_responses"]) {
    const field = format === "openai" ? "messages" : "input";
    const body = { [field]: [], previous_response_id: null, conversation: null };
    assert.deepEqual(apply(body, ingress(context(format), { body })), { ...body, [field]: preset });
  }
});

test("Separate presets have no shared state and preserve a stable prefix across client turns", () => {
  const firstTurn = { model: "example-model", messages: [{ role: "user", content: "问题一" }] };
  const secondTurn = {
    ...firstTurn,
    messages: [...firstTurn.messages, { role: "assistant", content: "回答一" }, { role: "user", content: "问题二" }],
  };
  const other = [{ role: "user", content: "润色以下文章" }];
  const before = structuredClone({ firstTurn, secondTurn, preset, other });
  const initialPatch = ingress(context(), { body: firstTurn });
  const otherPatch = ingress(context("openai", other), { body: firstTurn });
  const laterPatch = ingress(context(), { body: secondTurn });
  const renamed = { ...context(), instance: { id: "renamed", name: "仅修改名称" } };

  assert.deepEqual(apply(firstTurn, otherPatch), { ...firstTurn, messages: [...other, ...firstTurn.messages] });
  assert.deepEqual(ingress(renamed, { body: firstTurn }), initialPatch);
  assert.deepEqual(apply(secondTurn, laterPatch), { ...secondTurn, messages: [...preset, ...secondTurn.messages] });
  assert.deepEqual(
    apply(secondTurn, laterPatch).messages.slice(0, preset.length + firstTurn.messages.length),
    apply(firstTurn, initialPatch).messages,
  );
  assert.deepEqual({ firstTurn, secondTurn, preset, other }, before);
});

const customPreset = [
  { role: "custom", content: "  保留 custom 和 {{custom_role}} 原文\n🪐" },
  { role: "user", content: "示例问题" },
  { role: "assistant", content: "示例回答" },
  { role: "custom", content: "另一条设定" },
];

for (const example of [
  { name: "Chat", format: "openai", field: "messages", input: [
    { role: "system", content: "原始设定" }, { role: "user", content: "当前问题" },
  ] },
  { name: "Responses array", format: "openai_responses", field: "input", input: [
    { role: "system", content: "原始设定" }, { role: "user", content: "当前问题" },
  ] },
  { name: "Responses string", format: "openai_responses", field: "input", input: "  当前问题\n" },
]) {
  test(`${example.name} resolves every custom role from the instance field without changing text`, () => {
    const ctx = freeze({
      ...context(example.format),
      config: { custom_role: "developer", messages: structuredClone(customPreset) },
    });
    const body = freeze({
      model: "example-model", prompt_cache_key: "existing-key", stream: true,
      [example.field]: example.input,
    });
    const stringInput = typeof example.input === "string";
    const before = structuredClone({ ctx, body });
    const result = ingress(ctx, { body });
    assert.deepEqual(apply(body, result), {
      ...body,
      [example.field]: [
        ...(stringInput ? [] : [example.input[0]]),
        { role: "developer", content: "  保留 custom 和 {{custom_role}} 原文\n🪐" },
        { role: "user", content: "示例问题" },
        { role: "assistant", content: "示例回答" },
        { role: "developer", content: "另一条设定" },
        ...(stringInput ? [{ role: "user", content: example.input }] : [example.input[1]]),
      ],
    });
    assert.deepEqual(ingress(ctx, { body }), result);
    assert.deepEqual({ ctx, body }, before);
  });
}

test("Custom roles are resolved per instance and per request without rewriting saved placeholders", () => {
  const messages = freeze([{ role: "custom", content: "固定正文" }]);
  const first = freeze({ ...context(), config: { custom_role: "narrator", messages } });
  const second = freeze({ ...context(), config: { custom_role: "system", messages } });
  const body = freeze({ messages: [{ role: "custom", content: "客户端自己的角色" }] });
  const initial = ingress(first, { body });

  assert.deepEqual(apply(body, initial).messages, [
    { role: "narrator", content: "固定正文" }, ...body.messages,
  ]);
  assert.deepEqual(apply(body, ingress(second, { body })).messages, [
    { role: "system", content: "固定正文" }, ...body.messages,
  ]);
  assert.deepEqual(ingress(first, { body }), initial);
  assert.deepEqual(messages, [{ role: "custom", content: "固定正文" }]);
});

test("An unused custom role does not change existing user and assistant requests", () => {
  for (const format of ["openai", "openai_responses"]) {
    const body = format === "openai" ? { messages: [] } : { input: "当前问题" };
    const original = context(format);
    const expected = ingress(original, { body });
    for (const custom_role of ["system", "developer", "narrator"]) {
      const ctx = { ...original, config: { ...original.config, custom_role } };
      assert.deepEqual(ingress(ctx, { body }), expected);
    }
  }
});
