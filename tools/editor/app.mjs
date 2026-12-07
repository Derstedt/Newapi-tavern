import { HELP, MAX_IMPORT_BYTES, newDraft, newEntry, uiState, rowState, effectiveRule, changeMode, setOwnPlacement, exportEnvelope, exampleRequest, previewDraft, serializationExample, inspectImport, applyImport } from "./model.mjs";

let draft = newDraft();
let inspected = null;
let fileRead = 0;
let latestNotice = "";
let lastOverride = "system";
let activeWorker;
let previewTimeout;
let previewRevision = 0;
const workerURL = URL.createObjectURL(new Blob([JSON.parse(document.getElementById("preview-worker-source").textContent)], { type: "text/javascript" }));
window.addEventListener("pagehide", event => { activeWorker?.terminate(); if (!event.persisted) URL.revokeObjectURL(workerURL); });
window.addEventListener("pageshow", event => { if (event.persisted) updatePreview(); });
const byId = id => document.getElementById(id);
const roleOptions = [["system", "system · 系统指令"], ["user", "user · 用户消息"], ["assistant", "assistant · 助手消息"], ["custom", "自定义名称（高级）"]];
const messageTargets = [["system", "system · 现有系统消息"], ["user", "user · 现有用户消息"], ["assistant", "assistant · 现有助手消息"], ["custom", "按自定义角色名查找"], ["regex", "按正文正则查找"]];

function element(tag, properties = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(properties)) {
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key === "text") node.textContent = value;
    else if (key === "class") node.className = value;
    else if (key === "dataKey") node.dataset.key = value;
    else if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children);
  return node;
}
function explain(message) {
  const translations = {
    "Dynamic Tavern markers are not generated; existing client history is retained.": "未生成酒馆动态标记；保留客户端现有历史。",
    "Tavern sampling, character/world state and extension scripts are not executed.": "不执行酒馆采样参数、角色卡、世界书状态或扩展脚本。",
    "Tavern macros are preserved literally, not evaluated. Resolve them before import when needed.": "{{…}} 宏保留原文，不会执行；需要变量值时，请先在酒馆中展开为静态文本。",
    "custom_role must not be empty": "请填写共享的自定义角色名。",
    "target_role must not be empty": "请填写用于查找或计数的自定义角色名。",
    "Regex pattern must contain 1–2048 characters": "请填写 1～2048 字符的正则表达式；不要加两侧斜杠。",
    "Regex flags may only contain i, m, s, u": "正则标志仅支持 i、m、s、u。",
    "Invalid depth": "深度必须是 0～100000 的整数。",
    "Cannot insert before Responses instructions; embed into instructions instead": "Responses 独立 instructions 不在 input 数组中，不能在它之前新增消息；可改为嵌入其正文。",
  };
  if (translations[message]) return translations[message];
  if (message.startsWith("Invalid regex:")) return message.replace("Invalid regex:", "正则无法编译：");
  if (message.startsWith("No target found:")) return message.replace("No target found:", "未找到原消息目标：");
  return message;
}
const explainWarnings = warnings => warnings.map(explain).join("\n");

const paragraph = (text, cls = "hint") => element("p", { class: cls, text });
const button = (text, onclick, properties = {}) => element("button", { type: "button", text, onclick, ...properties });
function field(parent, id, title, control, help = "") {
  const box = element("div", { class: "field", dataKey: id }, [element("label", { htmlFor: id, text: title }), control]);
  if (help) box.append(paragraph(help));
  parent.append(box);
  return box;
}
function select(parent, id, title, options, value, set, help = "") {
  const control = element("select", { id, onchange: event => { set(event.target.value); refresh(); } },
    options.map(([key, label]) => element("option", { value: key, text: label })));
  control.value = value;
  field(parent, id, title, control, help);
}
function input(parent, id, title, value, set, help = "", type = "text") {
  const control = element(type === "textarea" ? "textarea" : "input", { id, ...(type !== "textarea" ? { type } : {}),
    value: value ?? "", ...(type === "number" ? { min: 0, max: 100000, step: 1 } : {}),
    oninput: event => { set(type === "number" ? event.target.value === "" ? NaN : Number(event.target.value) : event.target.value); updatePreview(); } });
  field(parent, id, title, control, help);
  return control;
}
function toggle(parent, id, title, checked, set, help = "") {
  parent.append(element("div", { class: "toggle", dataKey: id }, [element("input", { id, type: "checkbox", checked,
    onchange: event => { set(event.target.checked); refresh(); } }), element("label", { htmlFor: id, text: title })]));
  if (help) parent.append(paragraph(help));
}
function panel(title) { return element("section", { class: "panel" }, [element("h2", { text: title })]); }

function renderPlacement(parent, row, id) {
  const target = row ?? draft;
  const rule = effectiveRule(draft, row);
  select(parent, `${id}-mode`, "写入方式", [["relative", "相对注入 · 新增消息"], ["embed", "嵌入 · 修改现有正文"], ["depth", "深度注入 · 新增消息"]], rule.mode,
    mode => { latestNotice = changeMode(draft, mode, row); }, HELP[rule.mode]);
  if (rule.mode === "depth") {
    input(parent, `${id}-depth`, "从末尾往前数几条", rule.depth, value => target.depth = value, "0 = 历史末尾；1 = 倒数第一条之前；2 = 倒数第二条之前。", "number");
    select(parent, `${id}-depth-role`, "数哪些历史消息", [["all", "全部历史消息"], ["user", "只数 user"], ["assistant", "只数 assistant"], ["custom", "只数自定义角色"]], rule.depth_role, value => target.depth_role = value);
    if (rule.depth_role === "custom") input(parent, `${id}-target-role`, "要计数的角色名", rule.target_role, value => target.target_role = value, "查找原历史中的 role，不是给预设设置身份。");
    return;
  }
  const targets = rule.mode === "embed" ? messageTargets : [["head", "最前连续的 system/developer 指令块"], ...messageTargets, ["start", "整个消息数组的开头"], ["end", "整个消息数组的末尾"]];
  select(parent, `${id}-target`, rule.mode === "embed" ? "嵌入哪类现有消息" : "以哪里为参照", targets, rule.target, value => target.target = value);
  if (!["head", "start", "end"].includes(rule.target)) {
    select(parent, `${id}-occurrence`, rule.target === "regex" ? "选第几条匹配消息" : "选哪一条原消息", [["first", "第一条"], ["second", "第二条"], ["last", "最后一条"], ["penultimate", "倒数第二条"]], rule.occurrence, value => target.occurrence = value, "始终按本次输入的原始消息编号，不把本插件新增的条目计入。");
  }
  if (rule.target === "custom") input(parent, `${id}-target-role`, "要查找的角色名", rule.target_role, value => target.target_role = value, "例如 developer。该字段只定位现有消息。");
  if (rule.target === "regex") {
    input(parent, `${id}-pattern`, "要匹配的正文（正则表达式）", rule.pattern, value => target.pattern = value, "例如 ^章节 匹配以“章节”开头的文本；填写表达式本身，不要加 /…/ 两侧斜杠。");
    parent.append(paragraph(HELP.regex));
    select(parent, `${id}-regex-role`, "只在这些角色中匹配", [["any", "所有对话角色"], ...roleOptions], rule.regex_role, value => target.regex_role = value);
    if (rule.regex_role === "custom") input(parent, `${id}-target-role`, "正则筛选的角色名", rule.target_role, value => target.target_role = value);
    toggle(parent, `${id}-flags-enabled`, "设置正则标志（高级）", target._flagsEnabled ?? Boolean(rule.flags), checked => {
      target._flagsEnabled = checked;
      if (!checked) { target._flagsBackup = rule.flags; target.flags = ""; }
      else target.flags = target._flagsBackup ?? rule.flags;
    });
    if (target._flagsEnabled ?? Boolean(rule.flags)) input(parent, `${id}-flags`, "正则标志", rule.flags, value => target.flags = value, "可用 i（忽略大小写）、m（多行）、s（点匹配换行）、u（Unicode）；不要重复。");
    if (rule.mode === "embed") select(parent, `${id}-match-location`, "嵌入到匹配消息的哪里", [["message", "整条正文的开头 / 末尾"], ["match", "首个匹配片段的前面 / 后面"]], rule.match_location, value => target.match_location = value);
  }
  if (!["start", "end"].includes(rule.target)) {
    const options = rule.mode === "embed"
      ? rule.target === "regex" && rule.match_location === "match" ? [["before", "加在匹配片段之前"], ["after", "加在匹配片段之后"]]
        : [["before", "加在原正文开头"], ["after", "加在原正文末尾"]]
      : [["before", "在目标之前新增消息"], ["after", "在目标之后新增消息"]];
    select(parent, `${id}-side`, "具体位置", options, rule.side, value => target.side = value);
  }
  if (!["head", "start", "end"].includes(rule.target)) toggle(parent, `${id}-strict`, "找不到目标时终止请求", rule.missing === "error", checked => target.missing = checked ? "error" : "skip",
    "默认关闭：找不到目标就跳过该操作，不自动创建替代消息。例如只有一条 user 时，第二条 user 不存在。");
}

function renderFormatting(root, view) {
  if (!view.hasEmbed) return;
  const box = panel("嵌入正文怎么拼接");
  select(box, "serialization", "正文格式", [["plain", "只拼接正文 · 一般指令"], ["labels", "正文前加角色名 · 示例对话"], ["json", "JSON 文本 · 保留数据结构"]], draft.serialization, value => draft.serialization = value, HELP[draft.serialization]);
  const types = [["blank", "段落间空一行（两个换行）"], ["newline", "换到下一行（一个换行）"], ["none", "不分隔（直接连接）"], ["custom", "自定义分隔文本"]];
  const automatic = draft.separator === "\n\n" ? "blank" : draft.separator === "\n" ? "newline" : draft.separator === "" ? "none" : "custom";
  const style = draft._separatorStyle ?? automatic;
  select(box, "separator-style", "文本之间怎么隔开", types, style, value => {
    draft._separatorStyle = value;
    if (value === "custom") draft.separator = draft._separatorBackup ?? "";
    else { if (style === "custom") draft._separatorBackup = draft.separator; draft.separator = { blank: "\n\n", newline: "\n", none: "" }[value]; }
  }, HELP.separator);
  if (style === "custom") input(box, "separator", "自定义分隔文本", draft.separator, value => draft.separator = value,
    "输入真实文本或按 Enter 换行。输入字面量 \\n 会原样发送两个字符；下方转义显示可核对。", "textarea");
  box.append(paragraph(`实际分隔符（JSON 转义显示）：${JSON.stringify(draft.separator)}`, "hint separator-value"));
  const example = element("details", { open: true }, [element("summary", { text: "看一个完整例子：原 system 正文 S，预设 user:P 与 assistant:Q" })]);
  example.append(paragraph("以下是演示，不修改你的条目。按当前格式与分隔符嵌入到 S 之后；结果始终只有一条 system。"));
  example.append(element("pre", { id: "serialization-example", text: JSON.stringify(serializationExample(draft.serialization, draft.separator).after, null, 2) }));
  box.append(example);
  const comparison = element("details", {}, [element("summary", { text: "不知道选哪个？查看三种方式对照" })]);
  for (const [kind, title] of [["plain", "只拼接正文"], ["labels", "加角色名"], ["json", "JSON 文本"]]) {
    comparison.append(element("h3", { text: title }), paragraph(HELP[kind]), element("pre", { text: JSON.stringify(serializationExample(kind).after, null, 2) }));
  }
  box.append(comparison);
  root.append(box);
}

function renderRoles(root, view) {
  if (!view.needsRoles) return;
  const box = panel(view.hasInsertion ? "预设使用哪个角色" : "正文中记录什么角色名");
  box.append(paragraph(view.hasInsertion ? HELP.role : "所有操作均为嵌入；这里的角色只写进标签或 JSON 文本。实际 API role 仍是被嵌入的目标消息身份。"));
  toggle(box, "uniform-role", "所有条目使用同一角色值", draft.role_override !== "preserve", checked => {
    if (checked) draft.role_override = lastOverride;
    else { lastOverride = draft.role_override; draft.role_override = "preserve"; }
  }, "关闭时，在每条正文旁选择角色；开启后隐藏单条角色设置，避免同时出现两套有效选择。");
  if (draft.role_override !== "preserve") select(box, "role-override", "统一角色", roleOptions, draft.role_override, value => { draft.role_override = value; lastOverride = value; });
  if (view.needsShared) input(box, "shared-custom-role", "共享的自定义角色名", draft.custom_role, value => draft.custom_role = value,
    view.hasInsertion ? "此值会写入 API role，不是人物昵称。上游不支持时会拒绝请求；常规系统指令直接选 system。" : "只作为嵌入正文中的标签 / JSON role 文本，不改变目标消息的 API 身份。");
  root.append(box);
}

function renderRows(root) {
  const box = panel("预设条目");
  if (!draft.messages.length) box.append(paragraph("还没有正文。添加第一条后，右侧立即展示实际请求。"));
  draft.messages.forEach((row, index) => {
    const state = rowState(draft, row);
    const id = `row-${index}`;
    const card = element("article", { class: "row", dataKey: id });
    const actions = element("div", { class: "actions" }, [
      button("上移", () => { [draft.messages[index - 1], draft.messages[index]] = [row, draft.messages[index - 1]]; refresh(); }, { disabled: index === 0, "aria-label": `第 ${index + 1} 条上移` }),
      button("下移", () => { [draft.messages[index + 1], draft.messages[index]] = [row, draft.messages[index + 1]]; refresh(); }, { disabled: index === draft.messages.length - 1, "aria-label": `第 ${index + 1} 条下移` }),
      button("删除", () => { draft.messages.splice(index, 1); refresh(); }, { class: "danger-button", "aria-label": `删除第 ${index + 1} 条` }),
    ]);
    card.append(element("div", { class: "row-head" }, [element("h3", { text: `第 ${index + 1} 条` }), actions]));
    toggle(card, `${id}-enabled`, "使用此条目", state.active, value => row.enabled = value);
    if (state.active) {
      input(card, `${id}-name`, "条目备注（可留空，不发送）", row.name, value => row.name = value);
      if (state.showRole) {
        select(card, `${id}-role`, state.rule.mode !== "embed" ? "本条新增消息的角色" : draft.serialization === "json" ? "JSON 文本中的 role 值" : "正文前面的角色标签", roleOptions, row.role, value => row.role = value);
        if (row.role === "custom") {
          const own = row._ownCustom ?? Boolean(row.custom_role);
          toggle(card, `${id}-own-role`, "为本条单独填写自定义名称", own, value => {
            row._ownCustom = value;
            if (value) row.custom_role = row._customBackup ?? "";
            else { row._customBackup = row.custom_role; row.custom_role = ""; }
          }, "关闭时使用上方共享名称；开启后才需要单独输入。");
          if (own) input(card, `${id}-custom-role`, "本条自定义名称", row.custom_role, value => row.custom_role = value);
        }
      }
      input(card, `${id}-content`, "正文", row.content, value => row.content = value, "空格和换行会保留；正文中的 {{…}} 不会执行酒馆宏。", "textarea");
      if (state.showOverride) toggle(card, `${id}-override`, "本条单独设置位置", row.override === true, value => setOwnPlacement(draft, row, value));
      if (state.showPlacement) {
        const rule = element("section", { class: "rule", "aria-label": `第 ${index + 1} 条独立规则` });
        renderPlacement(rule, row, id);
        card.append(rule);
      } else card.append(paragraph(draft.grouping === "whole" ? "随整套预设一起处理；本条不单独定位。" : "沿用上方默认写入规则。"));
    } else card.append(paragraph("已停用：本条不发送，也不影响当前可见的角色与排版选项。开启后可继续编辑。"));
    box.append(card);
  });
  box.append(button("添加条目", () => { draft.messages.push(newEntry()); refresh(); byId(`row-${draft.messages.length - 1}-content`)?.focus(); }, { id: "add-entry", class: "primary", disabled: draft.messages.length >= 512 }));
  root.append(box);
}

function refresh() {
  const focused = document.activeElement?.id;
  const root = byId("main");
  root.replaceChildren();
  const range = panel("1. 决定怎样安排整套预设");
  select(range, "grouping", "处理范围", [["whole", "整套：统一位置、保持顺序"], ["separate", "逐条：允许不同位置与写入方式"]], draft.grouping, value => draft.grouping = value, HELP[draft.grouping]);
  if (latestNotice) range.append(paragraph(latestNotice, "notice"));
  if (draft._warnings?.length) range.append(paragraph(explainWarnings(draft._warnings), "notice"));
  root.append(range);
  const view = uiState(draft);
  if (view.showDefault) {
    const rule = panel(draft.grouping === "whole" ? "2. 选择写入方式与位置" : "2. 默认写入规则");
    if (draft.grouping === "separate") rule.append(paragraph("只作用于未开启“本条单独设置位置”的条目。每条都已独立设置时，此区自动隐藏。"));
    renderPlacement(rule, undefined, "default");
    root.append(rule);
  }
  renderFormatting(root, view);
  renderRoles(root, view);
  renderRows(root);
  updatePreview();
  if (focused) byId(focused)?.focus({ preventScroll: true });
}

function updatePreview() {
  const revision = ++previewRevision;
  activeWorker?.terminate();
  clearTimeout(previewTimeout);
  byId("export-json").hidden = true;
  byId("export-json").value = "";
  byId("export-status").textContent = "配置变更后请重新生成配置包。";
  const format = byId("preview-format").value;
  const status = byId("preview-status");
  const before = byId("preview-before");
  const after = byId("preview-after");
  const warnings = byId("preview-warnings");
  after.textContent = "";
  warnings.textContent = "";
  status.textContent = "正在计算当前配置…";
  status.className = "summary";
  status.dataset.status = "pending";
  const failed = message => {
    if (revision !== previewRevision) return;
    activeWorker?.terminate();
    clearTimeout(previewTimeout);
    status.textContent = `当前配置不能生成请求：${explain(message)}`;
    status.className = "summary error";
    status.dataset.status = "error";
  };
  try {
    const body = byId("custom-request").checked ? JSON.parse(byId("request-json").value) : exampleRequest(format);
    before.textContent = JSON.stringify(body, null, 2);
    const worker = new Worker(workerURL);
    activeWorker = worker;
    worker.onmessage = ({ data }) => {
      if (revision !== previewRevision) return;
      clearTimeout(previewTimeout);
      worker.terminate();
      if (!data.ok) { failed(data.error); return; }
      const output = data.value;
      after.textContent = JSON.stringify(output.body, null, 2);
      warnings.textContent = explainWarnings(output.warnings);
      const field = format === "openai" ? "messages" : "input";
      const count = value => Array.isArray(value) ? value.length : typeof value === "string" ? 1 : 0;
      status.textContent = `${count(body[field])} → ${count(output.body[field])} 条消息；${output.operations} 处改动。${output.operations ? "下方是当前配置的实际结果。" : "请求未改变，请查看说明。"}`;
      status.className = "summary " + (output.operations ? "success" : "");
      status.dataset.status = output.operations ? "success" : "unchanged";
    };
    worker.onerror = () => failed("预览计算失败；请检查当前浏览器是否允许本地 Worker。");
    previewTimeout = setTimeout(() => failed("预览超过 1.5 秒，已停止计算。请简化正则或缩小示例请求；页面仍可编辑。"), 1500);
    worker.postMessage({ draft, body, format });
  } catch (error) {
    if (error instanceof SyntaxError) before.textContent = "请求 JSON 尚不合法。";
    failed(error.message);
  }
  const example = byId("serialization-example");
  if (example) example.textContent = JSON.stringify(serializationExample(draft.serialization, draft.separator).after, null, 2);
  const separator = document.querySelector(".separator-value");
  if (separator) separator.textContent = `实际分隔符（JSON 转义显示）：${JSON.stringify(draft.separator)}`;
}

function resetInspection(message = "JSON 已修改，请重新解析后应用。") {
  inspected = null;
  byId("apply-import").disabled = true;
  byId("append-import").disabled = true;
  byId("import-status").textContent = message;
  byId("import-status").className = "summary";
  byId("import-warnings").textContent = "";
  byId("import-preview-box").hidden = true;
  byId("import-preview").textContent = "";
}
function parseImport() {
  resetInspection();
  try {
    inspected = inspectImport(byId("import-text").value, byId("order-field").hidden ? undefined : byId("import-order").value || undefined);
    const orders = byId("import-order");
    const previous = orders.value;
    orders.replaceChildren(...inspected.groups.map(id => element("option", { value: id, text: id })));
    if (inspected.orderId) orders.value = inspected.orderId;
    else if (inspected.groups.includes(previous)) orders.value = previous;
    byId("order-field").hidden = inspected.groups.length <= 1;
    byId("apply-import").disabled = inspected.type === "selection";
    byId("append-import").disabled = ["selection", "config"].includes(inspected.type);
    byId("apply-import").textContent = inspected.type === "config" ? "恢复完整配置" : "替换当前条目";
    byId("import-status").textContent = inspected.summary;
    byId("import-warnings").textContent = explainWarnings(inspected.warnings);
    byId("import-preview-box").hidden = inspected.type === "selection";
    byId("import-preview").textContent = inspected.type === "config" ? JSON.stringify(exportEnvelope(inspected.draft), null, 2) : JSON.stringify(inspected.rows, null, 2);
  } catch (error) { resetInspection(explain(error.message)); byId("import-status").className = "summary error"; }
}
byId("import-file").addEventListener("change", async event => {
  const file = event.target.files[0];
  const ticket = ++fileRead;
  resetInspection("正在读取所选文件…");
  byId("order-field").hidden = true;
  if (!file) { resetInspection("尚未选择文件。"); return; }
  try {
    if (file.size > MAX_IMPORT_BYTES) throw new Error("文件超过 1 MiB，请拆分预设");
    const contents = await file.text();
    if (ticket !== fileRead) return;
    byId("import-text").value = contents;
    parseImport();
  } catch (error) { if (ticket === fileRead) { resetInspection(explain(error.message)); byId("import-status").className = "summary error"; } }
});
byId("import-text").addEventListener("input", () => { ++fileRead; byId("order-field").hidden = true; resetInspection(); });
byId("import-order").addEventListener("change", parseImport);
byId("parse-import").addEventListener("click", parseImport);
for (const [id, append] of [["apply-import", false], ["append-import", true]]) byId(id).addEventListener("click", () => {
  if (!inspected) return;
  try {
    draft = applyImport(draft, inspected, append);
    latestNotice = "导入已应用到当前草稿；右侧可核对结果。仍需导出配置包并在 New API 保存。";
    refresh();
    resetInspection("已应用。需要再次导入或追加时，请重新解析。");
  } catch (error) { byId("import-status").textContent = error.message; byId("import-status").className = "summary error"; }
});
byId("preview-format").addEventListener("change", () => { if (!byId("custom-request").checked) byId("request-json").value = JSON.stringify(exampleRequest(byId("preview-format").value), null, 2); updatePreview(); });
byId("custom-request").addEventListener("change", () => { byId("request-field").hidden = !byId("custom-request").checked; if (!byId("request-json").value) byId("request-json").value = JSON.stringify(exampleRequest(byId("preview-format").value), null, 2); updatePreview(); });
byId("request-json").addEventListener("input", updatePreview);
function generateExport() {
  const value = JSON.stringify(exportEnvelope(draft), null, 2);
  byId("export-json").value = value;
  byId("export-json").hidden = false;
  return value;
}
byId("copy-config").addEventListener("click", async () => {
  try {
    const value = generateExport();
    const revision = previewRevision;
    try {
      await navigator.clipboard.writeText(value);
      byId("export-status").textContent = revision === previewRevision
        ? "已复制。到 New API 选择“可视化编辑器完整配置”，粘贴并保存。"
        : "复制的是点击时的旧配置。配置已变化，请重新生成配置包。";
    } catch {
      if (revision !== previewRevision) { byId("export-status").textContent = "配置已变化，请重新生成配置包后复制。"; return; }
      byId("export-json").focus(); byId("export-json").select();
      byId("export-status").textContent = "浏览器不允许自动复制。已选中下方配置包，请手动 Ctrl+C / ⌘C。";
    }
  } catch (error) { byId("export-status").textContent = `未导出：${error.message}`; }
});
byId("download-config").addEventListener("click", () => {
  try {
    const value = generateExport();
    const url = URL.createObjectURL(new Blob([value + "\n"], { type: "application/json" }));
    const link = element("a", { href: url, download: "newapi-tavern-config.json" });
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    byId("export-status").textContent = "已生成下载。此文件可重新导入本编辑器恢复有效配置，也可将完整内容粘贴到 New API。";
  } catch (error) { byId("export-status").textContent = `未导出：${error.message}`; }
});
refresh();
