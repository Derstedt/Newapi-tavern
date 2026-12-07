import { meta, preparePreset, ingress, unpackEditorConfig } from "../../plugin.js";

export const CONFIG_KIND = "newapi-tavern-config";
export const MAX_IMPORT_BYTES = 1024 * 1024;
export const RULE_KEYS = ["mode", "target", "occurrence", "side", "depth", "depth_role", "target_role", "pattern", "flags", "regex_role", "match_location", "missing"];
const ruleDefaults = Object.fromEntries(RULE_KEYS.map(key => [key, meta.configSchema.properties[key].default]));
const knownRoles = ["system", "user", "assistant", "custom"];
const clone = value => structuredClone(value);
const fail = message => { throw new Error(message); };
const record = value => value !== null && typeof value === "object" && !Array.isArray(value);

export const HELP = {
  relative: "新增消息，不改原消息正文。例如在第一条 user 之前加入一条 system。",
  embed: "只修改选定消息的正文，不增加消息。选中 system 后，最终仍由这一条 system 承载整段正文。",
  depth: "新增消息，从原历史末尾计数。深度 0 放末尾，1 放倒数第一条之前；超出历史长度时放历史开头。前导 system/developer 不计入。",
  whole: "整套只定位一次。新增消息时，各条仍是独立 API 消息，连续放在同一位置；嵌入时才把整套转成一段正文。",
  separate: "每条默认沿用下方规则；打开某条的“单独设置位置”才允许它使用不同方式与位置。",
  plain: "一般指令优先选这一项。只连接正文，不加入 [user] 等角色名。纯正文嵌入时，预设角色不参与输出。",
  labels: "适合保留示例对话的阅读层次。在正文前加 [user]、[assistant] 等标签；标签只是文字，不会创建这些 API 角色。",
  json: "仅在确实需要结构化文本时选择。把 [{role, content}, …] 序列化后放入目标正文；这不是新增消息，也不是嵌套 API 消息。",
  separator: "用于预设正文之间，以及原正文与嵌入文本之间。JSON 格式内部由 JSON 排版，但它与原正文之间仍使用此分隔符。新增消息不使用分隔符。",
  role: "这里是 API 的 role，不是人物名字。普通新增消息使用 system / user / assistant；自定义名称需要上游支持。嵌入中的角色标签不改变目标消息身份。",
  regex: "只查找原消息的文本段，不扫描图片、工具参数或此前插入的文字。先筛选角色，再选择第几条匹配消息；片段定位使用该消息中的首个匹配。",
};

function nativeRow(entry) {
  const row = { ...pickRow(entry), enabled: entry.enabled !== false };
  if (typeof row.role === "string" && !knownRoles.includes(row.role)) {
    row.custom_role = row.role;
    row.role = "custom";
  }
  return row;
}

export function newDraft(config) {
  const fresh = config === undefined;
  const value = config ?? {};
  if (!record(value)) fail("配置必须是 JSON 对象");
  const defaults = { source: "panel", ...ruleDefaults, grouping: "whole", role_override: "preserve", custom_role: "system",
    serialization: fresh ? "plain" : "labels", separator: "\n\n", messages: [] };
  const allowed = ["grouping", "role_override", "custom_role", "serialization", "separator", "messages", ...RULE_KEYS];
  const draft = { ...defaults, ...Object.fromEntries(allowed.filter(key => value[key] !== undefined).map(key => [key, clone(value[key])])), source: "panel" };
  if (value.source === "json") {
    // Freeze the imported runtime result, including Tavern's same-depth order.
    // This is explicit static conversion, not a second Tavern parser.
    const prepared = preparePreset(value);
    draft.messages = prepared.entries.map(({ role, content, placement }) => nativeRow({ role, content,
      enabled: true, override: value.grouping === "separate", ...placement }));
    draft._warnings = [...prepared.warnings, "已转换为可编辑的静态条目；后续按列表顺序处理，不再运行酒馆动态功能。"];
  } else {
    if (!Array.isArray(draft.messages)) fail("messages 必须是数组");
    draft.messages = draft.messages.map(entry => record(entry) ? nativeRow(entry) : fail("每个条目必须是对象"));
  }
  return draft;
}

export function newEntry() { return { enabled: true, name: "", role: "user", custom_role: "", content: "", override: false }; }

export function effectiveRule(draft, row) {
  const base = { ...ruleDefaults, ...Object.fromEntries(RULE_KEYS.filter(key => draft[key] !== undefined).map(key => [key, draft[key]])) };
  return draft.grouping === "separate" && row?.override ? { ...base,
    ...Object.fromEntries(RULE_KEYS.filter(key => row[key] !== undefined).map(key => [key, row[key]])) } : base;
}

export function uiState(draft) {
  const active = draft.messages.filter(row => row.enabled !== false);
  const rules = active.length ? active.map(row => effectiveRule(draft, row)) : [effectiveRule(draft)];
  const hasEmbed = rules.some(rule => rule.mode === "embed");
  const needsRoles = rules.some(rule => rule.mode !== "embed" || draft.serialization !== "plain");
  const needsShared = needsRoles && (draft.role_override === "custom" || draft.role_override === "preserve" && active.some(row =>
    row.role === "custom" && !(row._ownCustom ?? Boolean(row.custom_role)) && (effectiveRule(draft, row).mode !== "embed" || draft.serialization !== "plain")));
  return { hasEmbed, needsRoles, needsShared, hasInsertion: rules.some(rule => rule.mode !== "embed"),
    showDefault: draft.grouping !== "separate" || !active.length || active.some(row => !row.override) };
}

export function rowState(draft, row) {
  const rule = effectiveRule(draft, row);
  const active = row.enabled !== false;
  const rolesMatter = rule.mode !== "embed" || draft.serialization !== "plain";
  return { active, rule, showRole: active && rolesMatter && draft.role_override === "preserve",
    showOverride: active && draft.grouping === "separate", showPlacement: active && draft.grouping === "separate" && row.override === true };
}

export function changeMode(draft, mode, row) {
  const state = row ?? draft;
  const prior = effectiveRule(draft, row);
  if (!["relative", "embed", "depth"].includes(mode)) fail("未知处理方式");
  state.mode = mode;
  if (mode === "embed" && ["head", "start", "end"].includes(prior.target)) {
    state.target = "system";
    return "嵌入必须选择现有消息，已将原来的数组边界改为 system 消息；没有 system 时按“找不到目标”策略处理。";
  }
  return "";
}

export function setOwnPlacement(draft, row, enabled) {
  if (enabled && row.mode === undefined) Object.assign(row, effectiveRule(draft));
  row.override = enabled;
}

function activeRule(rule) {
  const out = { mode: rule.mode };
  if (rule.mode === "depth") {
    out.depth = rule.depth;
    out.depth_role = rule.depth_role;
    if (rule.depth_role === "custom") out.target_role = rule.target_role;
  } else {
    out.target = rule.target;
    if (!["start", "end"].includes(rule.target)) out.side = rule.side;
    if (!["head", "start", "end"].includes(rule.target)) {
      out.occurrence = rule.occurrence;
      out.missing = rule.missing;
    }
    if (rule.target === "custom") out.target_role = rule.target_role;
    if (rule.target === "regex") {
      out.pattern = rule.pattern;
      out.flags = rule.flags;
      out.regex_role = rule.regex_role;
      if (rule.regex_role === "custom") out.target_role = rule.target_role;
      if (rule.mode === "embed") out.match_location = rule.match_location;
    }
  }
  return out;
}

export function compileDraft(draft) {
  if (!["whole", "separate"].includes(draft.grouping)) fail("请选择整套或逐条处理");
  const view = uiState(draft);
  const result = { source: "panel", grouping: draft.grouping,
    ...(view.showDefault ? activeRule(effectiveRule(draft)) : { mode: "relative", target: "head", side: "after" }),
    role_override: view.needsRoles ? draft.role_override : "preserve",
    custom_role: view.needsShared ? draft.custom_role : "system",
    serialization: view.hasEmbed ? draft.serialization : "plain",
    separator: view.hasEmbed ? draft.separator : "\n\n",
    messages: draft.messages.map((row, index) => {
      if (row.enabled === false) return { ...pickRow(row), enabled: false };
      const rule = effectiveRule(draft, row);
      const roleVisible = (rule.mode !== "embed" || draft.serialization !== "plain") && draft.role_override === "preserve";
      if (roleVisible && row.role === "custom" && row._ownCustom && !row.custom_role?.trim()) fail(`第 ${index + 1} 条已开启自定义名称，请填写名称，或关闭开关使用共享名称`);
      return { name: typeof row.name === "string" ? row.name : "", enabled: true,
        role: roleVisible ? row.role : "user", content: row.content,
        ...(roleVisible && row.role === "custom" && row.custom_role ? { custom_role: row.custom_role } : {}),
        ...(draft.grouping === "separate" && row.override ? { override: true, ...activeRule(rule) } : {}) };
    }) };
  preparePreset(result);
  return result;
}
function pickRow(row) {
  return Object.fromEntries(["name", "role", "custom_role", "content", "override", ...RULE_KEYS]
    .filter(key => row[key] !== undefined).map(key => [key, clone(row[key])]));
}

export function exportEnvelope(draft) {
  return { kind: CONFIG_KIND, version: 1, config: compileDraft(draft) };
}

export function exampleRequest(format = "openai") {
  if (format === "openai_responses") return { model: "example-model", instructions: "原始系统设定 S", input: [
    { role: "user", content: "第一条用户消息 U1" }, { role: "assistant", content: "第一次回答 A1" }, { role: "user", content: "最后一条用户消息 U2" } ] };
  return { model: "example-model", messages: [{ role: "system", content: "原始系统设定 S" },
    { role: "user", content: "第一条用户消息 U1" }, { role: "assistant", content: "第一次回答 A1" }, { role: "user", content: "最后一条用户消息 U2" }] };
}

export function applyPreviewPatch(body, result) {
  const output = clone(body);
  for (const effect of result.effects ?? []) {
    if (effect.type !== "json.patch") fail("预览遇到不支持的效果");
    for (const { op, path, value } of effect.ops) {
      const keys = path.slice(1).split("/").map(key => key.replace(/~1/g, "/").replace(/~0/g, "~"));
      if (keys.some(key => ["__proto__", "constructor", "prototype"].includes(key))) fail("不支持的预览路径");
      const key = keys.pop();
      let parent = output;
      for (const part of keys) parent = parent[part];
      if (op === "add" && Array.isArray(parent)) parent.splice(Number(key), 0, clone(value));
      else if (op === "replace" || op === "add") parent[key] = clone(value);
      else fail("预览遇到不支持的补丁");
    }
  }
  return output;
}

export function previewConfig(config, body, format = "openai") {
  if (!record(body)) fail("示例请求必须是 JSON 对象");
  const path = format === "openai" ? "/v1/chat/completions" : "/v1/responses";
  if (!["openai", "openai_responses"].includes(format)) fail("请选择 Chat 或 Responses");
  const prepared = preparePreset(config);
  const result = ingress({ stage: "ingress", format, path, config }, { body });
  const warnings = [...prepared.warnings];
  if (format === "openai_responses" && (body.previous_response_id != null || body.conversation != null)) warnings.push("此请求引用服务端历史，插件按既有规则不再注入。当前预览不是修改了服务端旧历史。");
  if (!prepared.entries.length) warnings.push("没有启用条目，实际请求不会变化。");
  else if (!result.effects?.length) warnings.push("没有产生修改：请检查输入格式、定位目标、空正文及找不到目标时的策略。");
  return { body: applyPreviewPatch(body, result), result, warnings,
    operations: (result.effects ?? []).reduce((sum, effect) => sum + effect.ops.length, 0) };
}
export function previewDraft(draft, body, format) { return previewConfig(compileDraft(draft), body, format); }

export function serializationExample(format, separator = "\n\n") {
  const before = { messages: [{ role: "system", content: "S" }] };
  const config = { mode: "embed", target: "system", side: "after", serialization: format, separator,
    messages: [{ role: "user", content: "P" }, { role: "assistant", content: "Q" }] };
  return { before, preset: config.messages, after: previewConfig(config, before).body };
}

export function inspectImport(rawText, orderId) {
  if (new TextEncoder().encode(rawText).length > MAX_IMPORT_BYTES) fail("文件超过 1 MiB，请拆分预设");
  let value;
  try { value = JSON.parse(rawText.replace(/^\uFEFF/, "")); }
  catch { fail("JSON 格式错误：请检查引号、逗号和括号"); }
  if (Array.isArray(value)) value = { messages: value };
  if (!record(value)) fail("预设必须是 JSON 对象或消息数组");
  if (value.kind !== undefined) {
    const config = unpackEditorConfig(value);
    preparePreset(config);
    const draft = newDraft(config);
    return { type: "config", draft, warnings: draft._warnings ?? [], groups: [], summary: "完整配置包：将恢复条目、位置、角色和排版设置。" };
  }
  if (["source", "grouping", "role_override", "serialization", "mode"].some(key => key in value)) {
    const config = value.source === "editor" ? unpackEditorConfig(value.editor_config) : value;
    const prepared = preparePreset(config);
    return { type: "config", draft: newDraft(config), warnings: prepared.warnings, groups: [],
      summary: "识别为完整实例配置：将恢复全局位置、角色、排版与条目，不会当作纯内容预设丢弃设置。" };
  }
  if (value.messages !== undefined && value.prompts !== undefined) fail("同一个预设不能同时包含 messages 和 prompts");
  if (value.messages !== undefined) {
    const prepared = preparePreset({ source: "json", preset: value, grouping: "separate" });
    return { type: "native", rows: value.messages.map(nativeRow), warnings: prepared.warnings, groups: [], summary: `原生预设：${value.messages.length} 条；保留条目自带的独立定位，当前整套模式下不会启用它们。全局角色覆盖与排版仍使用当前设置。` };
  }
  if (!Array.isArray(value.prompts)) fail("没有找到 messages 或酒馆 prompts 数组");
  const groups = Array.isArray(value.prompt_order) ? value.prompt_order.map(group => String(group?.character_id)) : [];
  const selected = orderId ?? (groups.includes("100001") ? "100001" : groups.length === 1 ? groups[0] : undefined);
  if (groups.length > 1 && selected === undefined) return { type: "selection", groups, warnings: [], summary: "文件包含多个排序组，请先在下方选择，再解析。" };
  const config = { source: "json", preset: value, order_id: selected ?? "100001", grouping: "separate" };
  const prepared = preparePreset(config);
  const rows = prepared.entries.map(({ role, content, placement }) => nativeRow({ role, content, enabled: true, override: true, ...placement }));
  return { type: "tavern", rows, groups, orderId: selected, warnings: [...prepared.warnings,
    "酒馆已转换为静态可编辑条目，应用后使用逐条定位。宏、角色卡、世界书和脚本不执行；同深度排序已固定为当前列表顺序。"],
    summary: `酒馆静态预设：${rows.length} 条启用文本。应用后切换为逐条定位，使用文件中的位置；全局角色覆盖与排版仍使用当前设置。` };
}

export function applyImport(draft, inspected, append = false) {
  if (inspected.type === "selection") fail("请先选定排序组");
  if (inspected.type === "config") {
    if (append) fail("完整配置包只能恢复，不能当作条目追加");
    return clone(inspected.draft);
  }
  const next = clone(draft);
  next.messages = append ? [...next.messages, ...clone(inspected.rows)] : clone(inspected.rows);
  if (next.messages.length > 512) fail("最多保存 512 条，请减少条目后导入");
  if (inspected.type === "tavern") next.grouping = "separate";
  next._warnings = [...inspected.warnings];
  compileDraft(next);
  return next;
}
