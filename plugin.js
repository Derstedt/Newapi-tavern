const text = (en, zh) => ({ en, zh });
const choice = (en, zh, values, value, titles = values) => ({
  type: "string", title: text(en, zh), enum: values, default: value,
  enumTitles: titles.map((title, i) => text(values[i], title)),
});
const string = (en, zh, value = "") => ({ type: "string", title: text(en, zh), default: value });
const roles = ["system", "user", "assistant", "custom"];

function placementFields() {
  return {
    mode: choice("Processing", "处理方式", ["relative", "embed", "depth"], "relative", ["相对注入", "嵌入现有消息", "深度注入"]),
    target: { ...choice("Target", "定位目标", ["head", "system", "user", "assistant", "custom", "regex", "start", "end"], "head",
      ["前导指令块", "system 消息", "user 消息", "assistant 消息", "自定义角色", "正则匹配", "请求开头", "请求末尾"]), visibleWhen: { mode: ["relative", "embed"] } },
    occurrence: { ...choice("Occurrence", "目标序号", ["first", "second", "last", "penultimate"], "first", ["第一条", "第二条", "最后一条", "倒数第二条"]), visibleWhen: { mode: ["relative", "embed"], target: ["system", "user", "assistant", "custom", "regex"] } },
    side: { ...choice("Side", "放在目标的哪一侧", ["before", "after"], "after", ["之前 / 正文开头", "之后 / 正文末尾"]), visibleWhen: { mode: ["relative", "embed"] } },
    depth: { type: "integer", title: text("Depth", "深度"), default: 0, minimum: 0, maximum: 100000,
      description: text("0 appends; N inserts before the Nth history message from the end", "0 为末尾；N 为倒数第 N 条历史消息之前；超出时放到历史开头"), visibleWhen: { mode: "depth" } },
    depth_role: { ...choice("Count history roles", "深度计数角色", ["all", "user", "assistant", "custom"], "all", ["全部对话消息", "仅 user", "仅 assistant", "自定义角色"]), visibleWhen: { mode: "depth" } },
    target_role: { ...string("Custom target role", "自定义定位角色", "developer"), minLength: 1,
      description: text("Used by custom target, depth and regex filters", "仅选自定义定位/计数/正则筛选角色时使用。它查找原消息，不决定新消息角色") },
    pattern: { ...string("Target regex", "目标正则表达式"), format: "textarea", maxLength: 2048, visibleWhen: { target: "regex", mode: ["relative", "embed"] } },
    flags: { ...string("Regex flags", "正则标志"), maxLength: 4, pattern: "^[imsu]*$", visibleWhen: { target: "regex", mode: ["relative", "embed"] } },
    regex_role: { ...choice("Regex role filter", "正则角色筛选", ["any", ...roles], "any", ["全部对话角色", "system", "user", "assistant", "自定义角色"]), visibleWhen: { target: "regex", mode: ["relative", "embed"] } },
    match_location: { ...choice("Embed at", "正则嵌入边界", ["message", "match"], "message", ["匹配消息的正文边界", "该消息中首个匹配片段的边界"]), visibleWhen: { target: "regex", mode: "embed" } },
    missing: choice("Missing target", "找不到目标时", ["skip", "error"], "skip", ["跳过此项", "报告错误"]),
  };
}
const placementSchema = placementFields();
const defaults = Object.fromEntries(Object.entries(placementSchema).map(([key, field]) => [key, field.default]));
const entryFields = Object.fromEntries(Object.entries(placementFields()).map(([key, field]) => [key, {
  ...field, visibleWhen: { ...field.visibleWhen, override: true },
}]));

export const meta = {
  apiVersion: 1,
  key: "context_preinject",
  name: text("Tavern Preset Processor", "酒馆预设后处理"),
  version: "2.1.0",
  author: { name: "Derstedt", url: "https://github.com/Derstedt" },
  website: "https://github.com/Derstedt/Newapi-tavern",
  description: text("Insert or embed saved presets by role, depth or regex", "按角色、深度或正则定位，整体或逐条注入、嵌入预设"),
  configSchema: {
    type: "object",
    properties: {
      source: { ...choice("Editing method", "编辑方式", ["panel", "json", "editor"], "panel", ["原生参数表单（兼容旧配置）", "导入预设内容 JSON", "可视化编辑器完整配置"]),
        description: text("Use tools/editor.html for guided controls, file import and live preview. Paste its complete package below; no server or credentials are needed", "首次使用建议打开 tools/editor.html：按步骤选择、侧栏导入、查看实际请求；导出完整配置包后选择第三项粘贴保存。无需服务器或凭据") },
      editor_config: { type: "object", format: "json", title: text("Editor configuration package", "粘贴编辑器导出的完整配置包"), default: {}, visibleWhen: { source: "editor" },
        description: text("Includes entries, positions, roles and text formatting. Other instance fields are not used in this mode", "此包包含条目、定位、角色和正文格式。此模式不再叠加下方旧表单参数；保存后点击右侧试一试核对") },
      preset: { type: "object", format: "json", title: text("Preset JSON", "预设 JSON"), default: {}, visibleWhen: { source: "json" },
        description: text("Paste a native {messages:[...]} or SillyTavern preset; use tools/importer.html for files", "粘贴原生 {messages:[...]} 或酒馆预设。酒馆仅导入静态文本，宏不执行；文件用 tools/importer.html 读取") },
      order_id: { ...string("SillyTavern order ID", "酒馆排序组 ID", "100001"), visibleWhen: { source: "json" } },
      grouping: choice("Processing unit", "如何安排条目", ["whole", "separate"], "whole", ["整套放在同一位置", "允许每条设置不同位置"]),
      custom_role: { ...string("Custom injection role", "共享自定义角色名称", "system"), minLength: 1 },
      role_override: choice("Injection role override", "覆盖所有条目的角色", ["preserve", ...roles], "preserve", ["保留每条角色", "system", "user", "assistant", "自定义角色"]),
      serialization: { ...choice("Embedding serialization", "嵌入时如何组织正文", ["plain", "labels", "json"], "labels", ["只拼接正文（一般指令）", "正文前加角色名（示例对话）", "JSON 文本（保留数据结构）"]),
        description: text("Embedding inherits the target role; labels/JSON are text, not API messages", "仅嵌入有效。例：原 system 正文 S，预设 user:P、assistant:Q。纯正文→S\n\nP\n\nQ；角色名→S\n\n[user]\nP\n\n[assistant]\nQ；JSON→S 后接 [{role:user,content:P},…] 的 JSON 文本。三者仍是原来一条 system，标签不是 API 身份。通常选纯正文；需示例对话选角色名；下游确需结构化文本才选 JSON。完整演示见可视化编辑器") },
      separator: { ...string("Text separator", "嵌入文本之间的分隔符", "\n\n"), format: "textarea",
        description: text("Only embedding uses this. Two actual line breaks by default, not the literal characters \\n. The guided editor offers visible choices", "仅嵌入使用。默认两个实际换行，即段落间空一行；不是字面量 \\n。可视化编辑器提供空一行、换行、不分隔及自定义选项，并显示转义后的真实值") },
      ...placementSchema,
      messages: {
        type: "array", title: text("Preset entries", "预设条目"), default: [], maxItems: 512, visibleWhen: { source: "panel" },
        items: { type: "object", title: text("Entry", "条目"), required: ["role", "content"], properties: {
          name: string("Name", "名称（不发送）"),
          enabled: { type: "boolean", title: text("Enabled", "使用此条目"), default: true },
          role: choice("Role", "本条预设角色", roles, "user", ["system", "user", "assistant", "自定义"]),
          custom_role: { ...string("Entry custom role", "本条自定义角色"), visibleWhen: { role: "custom" },
            description: text("Empty uses the instance custom role", "留空时使用上方统一的自定义注入角色") },
          content: { type: "string", title: text("Content", "正文"), format: "textarea" },
          override: { type: "boolean", title: text("Own placement (separate mode only)", "本条单独设置位置（仅逐条模式）"), default: false },
          ...entryFields,
        } },
      },
    },
  },
  samples: [
    { name: text("Chat example", "Chat 示例"), lang: "zh", format: "openai",
      body: { model: "example-model", messages: [{ role: "system", content: "原始系统设定" }, { role: "user", content: "解释惯性" }] } },
    { name: text("Responses example", "Responses 示例"), lang: "zh", format: "openai_responses",
      body: { model: "example-model", instructions: "原始系统设定", input: "解释惯性" } },
  ],
};


// The host supports sibling conditions only. The bundled editor handles the
// cross-row dependencies; the compatibility form keeps its original storage.
const nativeFields = meta.configSchema.properties;
const fieldOrder = ["source", "editor_config", "grouping", "mode", "target", "occurrence", "side",
  "depth", "depth_role", "regex_role", "target_role", "pattern", "flags", "match_location", "missing",
  "role_override", "custom_role", "serialization", "separator", "preset", "order_id", "messages"];
meta.configSchema.properties = Object.fromEntries(fieldOrder.map(key => {
  const field = nativeFields[key];
  if (!["source", "editor_config"].includes(key)) {
    field.visibleWhen = { ...field.visibleWhen, source: field.visibleWhen?.source ?? ["panel", "json"] };
  }
  return [key, field];
}));

export function unpackEditorConfig(envelope) {
  requireValue(object(envelope) && envelope.kind === "newapi-tavern-config" && envelope.version === 1,
    "Paste a complete newapi-tavern-config v1 package exported by tools/editor.html");
  requireValue(object(envelope.config) && ["panel", "json"].includes(envelope.config.source ?? "panel"),
    "The configuration package must contain a panel/json config, not another editor package");
  return envelope.config;
}

function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}
function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function settings(raw, base = defaults) {
  const result = { ...base };
  for (const [key, schema] of Object.entries(placementSchema)) {
    const value = raw[key];
    if (value === undefined) continue;
    requireValue(schema.type === "integer" ? Number.isInteger(value) && value >= 0 && value <= 100000 : typeof value === "string", `Invalid ${key}`);
    requireValue(!schema.enum || schema.enum.includes(value), `Invalid ${key}: ${value}`);
    result[key] = value;
  }
  requireValue(result.target_role.trim().length > 0, "target_role must not be empty");
  if (result.mode === "embed") requireValue(!["head", "start", "end"].includes(result.target), "Embedding requires a message target: system/user/assistant/custom/regex");
  if (result.target === "regex" && result.mode !== "depth") makeRegex(result);
  return result;
}
function makeRegex(rule) {
  requireValue(rule.pattern.length > 0 && rule.pattern.length <= 2048, "Regex pattern must contain 1–2048 characters");
  requireValue(/^[imsu]*$/.test(rule.flags), "Regex flags may only contain i, m, s, u");
  try { return new RegExp(rule.pattern, rule.flags); }
  catch (error) { throw new Error(`Invalid regex: ${error.message}`); }
}

function tavernEntries(preset, orderId, warnings) {
  requireValue(Array.isArray(preset.prompts) && preset.prompts.length <= 512, "prompts must be an array of at most 512 entries");
  const prompts = new Map();
  for (const prompt of preset.prompts) {
    requireValue(object(prompt) && typeof prompt.identifier === "string" && prompt.identifier.length > 0, "Each Tavern prompt needs an identifier");
    requireValue(!prompts.has(prompt.identifier), `Duplicate prompt identifier: ${prompt.identifier}`);
    prompts.set(prompt.identifier, prompt);
  }
  let order;
  if (preset.prompt_order !== undefined) {
    requireValue(Array.isArray(preset.prompt_order), "prompt_order must be an array");
    const matches = preset.prompt_order.filter(group => object(group) && String(group.character_id) === String(orderId));
    requireValue(matches.length <= 1, "Duplicate prompt_order character_id");
    const group = matches[0] ?? (preset.prompt_order.length === 1 ? preset.prompt_order[0] : null);
    requireValue(object(group) && Array.isArray(group.order), "Select an unambiguous Tavern order_id");
    order = group.order;
  } else {
    order = preset.prompts.map(prompt => ({ identifier: prompt.identifier, enabled: prompt.enabled !== false }));
  }
  requireValue(order.length <= 512, "At most 512 ordered prompts are supported");
  const seen = new Set();
  const entries = [];
  let afterHistory = false;
  for (const reference of order) {
    requireValue(object(reference) && typeof reference.identifier === "string", "Invalid prompt_order reference");
    requireValue(!seen.has(reference.identifier), `Duplicate order reference: ${reference.identifier}`);
    seen.add(reference.identifier);
    const prompt = prompts.get(reference.identifier);
    requireValue(prompt, `Unknown prompt identifier: ${reference.identifier}`);
    if (reference.identifier === "chatHistory") afterHistory = true;
    requireValue(reference.enabled === undefined || typeof reference.enabled === "boolean", "Order enabled must be boolean");
    if (reference.enabled === false) continue;
    if (prompt.marker) {
      warnings.add("Dynamic Tavern markers are not generated; existing client history is retained.");
      continue;
    }
    requireValue(typeof prompt.content === "string", `Prompt ${prompt.identifier} must have text content`);
    if (prompt.content === "") continue;
    requireValue(prompt.injection_trigger === undefined || Array.isArray(prompt.injection_trigger), `Invalid injection_trigger: ${prompt.identifier}`);
    requireValue(!prompt.injection_trigger?.length, `Prompt ${prompt.identifier} uses unsupported generation triggers`);
    const position = prompt.injection_position ?? 0;
    requireValue(position === 0 || position === 1, `Invalid injection_position: ${prompt.identifier}`);
    const depth = prompt.injection_depth ?? 4;
    const priority = prompt.injection_order ?? 100;
    requireValue(Number.isFinite(priority), `Invalid injection_order: ${prompt.identifier}`);
    entries.push({ role: prompt.role ?? "system", content: prompt.content, override: true,
      mode: position === 1 ? "depth" : "relative", target: afterHistory ? "end" : "head", side: "after",
      depth, depth_role: "all", _tavernPriority: priority });
  }
  warnings.add("Tavern sampling, character/world state and extension scripts are not executed.");
  return entries;
}

// Shared by runtime validation, the CLI and tests. No state is retained between requests.
export function preparePreset(config = {}) {
  if (config.source === "editor") return preparePreset(unpackEditorConfig(config.editor_config));
  const source = config.source ?? "panel";
  const grouping = config.grouping ?? "whole";
  const serialization = config.serialization ?? "labels";
  const separator = config.separator ?? "\n\n";
  const customRole = config.custom_role ?? "system";
  const override = config.role_override ?? "preserve";
  requireValue(["panel", "json"].includes(source), "Invalid preset source");
  requireValue(["whole", "separate"].includes(grouping), "Invalid grouping");
  requireValue(["plain", "labels", "json"].includes(serialization), "Invalid serialization");
  requireValue(typeof separator === "string", "separator must be text");
  requireValue(typeof customRole === "string" && customRole.trim().length > 0, "custom_role must not be empty");
  requireValue(["preserve", ...roles].includes(override), "Invalid role_override");
  const global = settings(config);
  const warnings = new Set();
  let tavern = false;
  let raw = config.messages ?? [];
  if (source === "json") {
    const preset = config.preset;
    requireValue(object(preset), "preset must be a JSON object");
    requireValue(!(preset.messages !== undefined && preset.prompts !== undefined), "Choose messages or prompts, not both");
    if (preset.messages !== undefined) {
      requireValue(preset.version === undefined || preset.version === 2, "Unsupported native preset version");
      raw = preset.messages;
    } else {
      tavern = true;
      raw = tavernEntries(preset, config.order_id ?? "100001", warnings);
    }
  }
  requireValue(Array.isArray(raw) && raw.length <= 512, "messages must be an array of at most 512 entries");
  const entries = [];
  for (const [index, entry] of raw.entries()) {
    requireValue(object(entry), `Entry ${index + 1} must be an object`);
    requireValue(entry.enabled === undefined || typeof entry.enabled === "boolean", `Entry ${index + 1}: enabled must be boolean`);
    if (entry.enabled === false) continue;
    requireValue(typeof entry.content === "string", `Entry ${index + 1}: content must be text`);
    requireValue(typeof entry.role === "string" && entry.role.trim().length > 0, `Entry ${index + 1}: role must not be empty`);
    requireValue(entry.override === undefined || typeof entry.override === "boolean", `Entry ${index + 1}: override must be boolean`);
    let role = override === "preserve" ? entry.role : override;
    if (role === "custom") role = override === "preserve" ? (entry.custom_role || customRole) : customRole;
    requireValue(typeof role === "string" && role.trim().length > 0, `Entry ${index + 1}: invalid custom role`);
    if (/\{\{[\s\S]*?\}\}/.test(entry.content)) warnings.add("Tavern macros are preserved literally, not evaluated. Resolve them before import when needed.");
    const placement = grouping === "separate" && entry.override ? settings(entry, global) : global;
    entries.push({ role, content: entry.content, placement, priority: tavern ? entry._tavernPriority : undefined });
  }
  // Tavern depth groups order by role, then injection_order. Native rows retain list order.
  if (grouping === "separate") {
    const groups = new Map();
    entries.forEach((entry, i) => {
      if (entry.priority === undefined || entry.placement.mode !== "depth") return;
      const depth = entry.placement.depth;
      if (!groups.has(depth)) groups.set(depth, []);
      groups.get(depth).push(i);
    });
    const rank = role => ({ user: 0, assistant: 1, system: 2 }[role] ?? 3);
    for (const indices of groups.values()) {
      const sorted = indices.map(i => entries[i]).sort((a, b) => rank(a.role) - rank(b.role) || a.priority - b.priority);
      indices.forEach((i, n) => { entries[i] = sorted[n]; });
    }
  }
  return { entries, grouping, serialization, separator, warnings: [...warnings] };
}
export function validateConfig(config) { preparePreset(config); }

function isMessage(item) {
  return object(item) && typeof item.role === "string" && !["tool", "function"].includes(item.role) && (item.type === undefined || item.type === "message");
}
function segments(node) {
  if (typeof node.content === "string") return [{ path: node.path, text: node.content }];
  if (!Array.isArray(node.content)) return [];
  return node.content.flatMap((part, i) => object(part) && ["text", "input_text", "output_text"].includes(part.type) && typeof part.text === "string"
    ? [{ path: `${node.path}/${i}/text`, text: part.text, annotations: part.annotations }] : []);
}
function choose(items, occurrence) {
  const index = { first: 0, second: 1, last: items.length - 1, penultimate: items.length - 2 }[occurrence];
  return items[index];
}
function findTarget(nodes, rule) {
  if (rule.target !== "regex") return choose(nodes.filter(node => node.role === (rule.target === "custom" ? rule.target_role : rule.target)), rule.occurrence);
  const regex = makeRegex(rule);
  const role = rule.regex_role === "custom" ? rule.target_role : rule.regex_role;
  const matches = [];
  for (const node of nodes) {
    if (role !== "any" && node.role !== role) continue;
    for (const segment of segments(node)) {
      const match = regex.exec(segment.text);
      if (match) {
        matches.push({ ...node, match: { ...segment, start: match.index, end: match.index + match[0].length } });
        break;
      }
    }
  }
  return choose(matches, rule.occurrence);
}
function toolSpans(items) {
  const starts = new Map();
  const legacy = new Map();
  const spans = [];
  items.forEach((item, i) => {
    if (!object(item)) return;
    if (item.role === "assistant" && typeof item.function_call?.name === "string") legacy.set(item.function_call.name, i);
    if (item.role === "function" && legacy.has(item.name)) spans.push([legacy.get(item.name), i + 1]);
    for (const call of Array.isArray(item.tool_calls) ? item.tool_calls : []) {
      if (typeof call?.id === "string") starts.set(call.id, i);
    }
    if (["function_call", "custom_tool_call"].includes(item.type) && typeof item.call_id === "string") starts.set(item.call_id, i);
    const id = item.role === "tool" ? item.tool_call_id : ["function_call_output", "custom_tool_call_output"].includes(item.type) ? item.call_id : undefined;
    if (typeof id === "string" && starts.has(id)) spans.push([starts.get(id), i + 1]);
  });
  return spans;
}
function safeGap(gap, spans, side) {
  let previous;
  do {
    previous = gap;
    for (const [start, end] of spans) if (start < gap && gap < end) gap = side === "after" ? end : start;
  } while (previous !== gap);
  return gap;
}
function serialize(messages, preset) {
  if (preset.serialization === "json") return JSON.stringify(messages, null, 2);
  return messages.map(message => preset.serialization === "labels" ? `[${message.role}]\n${message.content}` : message.content).join(preset.separator);
}

function plan(items, body, field, responses, preset) {
  let prefix = 0;
  while (prefix < items.length && isMessage(items[prefix]) && ["system", "developer"].includes(items[prefix].role)) prefix++;
  const nodes = items.flatMap((item, i) => isMessage(item) ? [{ role: item.role, content: item.content, path: `/${field}/${i}/content`, index: i,
    output: item.type === "message" && item.role === "assistant" && (typeof item.id === "string" || item.status !== undefined),
    present: Object.prototype.hasOwnProperty.call(item, "content") }] : []);
  if (responses && typeof body.instructions === "string") nodes.unshift({ role: "system", content: body.instructions, path: "/instructions", index: -1, present: true });
  const spans = toolSpans(items);
  const edits = new Map();
  const additions = new Map();
  function add(path, gap, value) {
    if (!additions.has(path)) additions.set(path, new Map());
    const gaps = additions.get(path);
    if (!gaps.has(gap)) gaps.set(gap, []);
    gaps.get(gap).push(value);
  }
  function edit(path, original, offset, value, side, present = true) {
    if (!edits.has(path)) edits.set(path, { original, present, parts: [] });
    edits.get(path).parts.push({ offset, value, side });
  }
  const groups = preset.grouping === "whole" ? [preset.entries] : preset.entries.map(entry => [entry]);
  for (const group of groups) {
    if (!group.length) continue;
    const rule = group[0].placement;
    const messages = group.map(({ role, content }) => ({ role, content }));
    let gap;
    if (rule.mode === "depth") {
      const counted = nodes.filter(node => node.index >= prefix && (rule.depth_role === "all" || node.role === (rule.depth_role === "custom" ? rule.target_role : rule.depth_role)));
      gap = rule.depth === 0 ? items.length : counted.length >= rule.depth ? counted[counted.length - rule.depth].index : prefix;
    } else if (["head", "start", "end"].includes(rule.target)) {
      gap = rule.target === "end" ? items.length : rule.target === "head" && rule.side === "after" ? prefix : 0;
    } else {
      const node = findTarget(nodes, rule);
      if (!node) {
        requireValue(rule.missing !== "error", `No target found: ${rule.target}/${rule.occurrence}`);
        continue;
      }
      if (rule.mode === "embed") {
        const payload = serialize(messages, preset);
        if (payload === "") continue;
        if (rule.target === "regex" && rule.match_location === "match") {
          const match = node.match;
          requireValue(!match.annotations?.length, "Cannot edit an annotated text span; use message-boundary embedding");
          edit(match.path, match.text, rule.side === "before" ? match.start : match.end, payload, rule.side);
        } else if (Array.isArray(node.content)) {
          const output = responses && node.role === "assistant" && (node.output || node.content.some(part => part?.type === "output_text"));
          const type = responses ? (output ? "output_text" : "input_text") : "text";
          const value = { type, text: rule.side === "before" ? payload + (node.content.length ? preset.separator : "") : (node.content.length ? preset.separator : "") + payload };
          if (output) value.annotations = [];
          if (!node.content.length && additions.get(node.path)?.get(0)?.length) value.text = preset.separator + value.text;
          add(node.path, rule.side === "before" ? 0 : node.content.length, value);
        } else {
          requireValue(node.content == null || typeof node.content === "string", "Target content is not a supported text container");
          const original = node.content ?? "";
          edit(node.path, original, rule.side === "before" ? 0 : original.length, payload, rule.side, node.present);
        }
        continue;
      }
      requireValue(node.index !== -1 || rule.side === "after", "Cannot insert before Responses instructions; embed into instructions instead");
      gap = node.index === -1 ? 0 : node.index + (rule.side === "after" ? 1 : 0);
    }
    gap = safeGap(gap, spans, rule.mode === "depth" ? "before" : rule.side);
    for (const message of messages) add(`/${field}`, gap, message);
  }
  const ops = [];
  for (const [path, { original, present, parts }] of edits) {
    parts.sort((a, b) => a.offset - b.offset);
    let content = "", cursor = 0;
    for (const [index, part] of parts.entries()) {
      content += original.slice(cursor, part.offset);
      content += original.length ? (part.side === "before" ? part.value + preset.separator : preset.separator + part.value)
        : (index ? preset.separator : "") + part.value;
      cursor = part.offset;
    }
    content += original.slice(cursor);
    ops.push({ op: present ? "replace" : "add", path, value: content });
  }
  // Inner content arrays must be patched before top-level insertions shift indices.
  const arrays = [...additions.entries()].sort(([a], [b]) => b.split("/").length - a.split("/").length);
  for (const [path, gaps] of arrays) {
    let offset = 0;
    for (const [gap, values] of [...gaps.entries()].sort(([a], [b]) => a - b)) {
      for (const value of values) ops.push({ op: "add", path: `${path}/${gap + offset++}`, value });
    }
  }
  return ops;
}

// Only used to normalize a Responses string, never to rebuild a media-bearing body.
function applyStringOps(input, ops) {
  const root = { input: [{ role: "user", content: input }] };
  for (const { op, path, value } of ops) {
    const keys = path.slice(1).split("/");
    const key = keys.pop();
    let parent = root;
    for (const part of keys) parent = parent[part];
    if (op === "add" && Array.isArray(parent)) parent.splice(Number(key), 0, value);
    else parent[key] = value;
  }
  return root.input;
}
export function ingress(ctx, req) {
  const chat = ctx.format === "openai" && ctx.path === "/v1/chat/completions";
  const responses = ctx.format === "openai_responses" && ctx.path === "/v1/responses";
  if (ctx.channel || req.form || (!chat && !responses)) return { action: "continue" };
  if (responses && (req.body?.previous_response_id != null || req.body?.conversation != null)) return { action: "continue" };
  const field = chat ? "messages" : "input";
  const value = req.body?.[field];
  const stringInput = responses && typeof value === "string";
  if (!stringInput && !Array.isArray(value)) return { action: "continue" };
  const preset = preparePreset(ctx.config);
  if (!preset.entries.length) return { action: "continue" };
  let ops = plan(stringInput ? [{ role: "user", content: value }] : value, req.body, field, responses, preset);
  if (stringInput) {
    const inputOps = ops.filter(op => op.path.startsWith("/input/"));
    ops = ops.filter(op => !op.path.startsWith("/input/"));
    if (inputOps.length) ops.push({ op: "replace", path: "/input", value: applyStringOps(value, inputOps) });
  }
  return ops.length ? { action: "continue", effects: [{ type: "json.patch", ops }] } : { action: "continue" };
}
