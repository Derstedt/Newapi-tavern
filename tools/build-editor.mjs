import { readFile, writeFile } from "node:fs/promises";
const root = new URL("../", import.meta.url);
const read = name => readFile(new URL(name, root), "utf8");
const wrap = (code, exports, imports = "") => `(() => {\n${imports}\n${code.replace(/^import .*;\n/gm, "").replace(/^export /gm, "")}\nreturn {${exports.join(",")}};\n})()`;
const engineNames = ["meta", "preparePreset", "ingress", "unpackEditorConfig"];
const modelNames = ["HELP", "CONFIG_KIND", "MAX_IMPORT_BYTES", "RULE_KEYS", "newDraft", "newEntry", "effectiveRule", "uiState", "rowState", "changeMode", "setOwnPlacement", "compileDraft", "exportEnvelope", "exampleRequest", "applyPreviewPatch", "previewConfig", "previewDraft", "serializationExample", "inspectImport", "applyImport"];
const bundle = `const engine = ${wrap(await read("plugin.js"), engineNames)};\nconst editor = ${wrap(await read("tools/editor/model.mjs"), modelNames, `const {${engineNames.join(",")}} = engine;`)};\n${wrap(await read("tools/editor/app.mjs"), [], `const {${modelNames.join(",")}} = editor;`)};`;
const worker = `const engine = ${wrap(await read("plugin.js"), engineNames)};\nconst editor = ${wrap(await read("tools/editor/model.mjs"), modelNames, `const {${engineNames.join(",")}} = engine;`)};\nonmessage = ({data}) => {try {postMessage({ok:true, value:editor.previewDraft(data.draft,data.body,data.format)});} catch(error) {postMessage({ok:false,error:error.message});}};`;
const output = (await read("tools/editor/shell.html"))
  .replace("/* WORKER_PAYLOAD */", () => JSON.stringify(worker).replace(/</g, "\\u003c"))
  .replace("/* EDITOR_BUNDLE */", () => bundle.replace(/<\/script/gi, "<\\/script"));
const path = new URL("tools/editor.html", root);
if (process.argv.includes("--check")) {
  if (await readFile(path, "utf8") !== output) throw new Error("tools/editor.html is stale: run npm run build:editor");
  console.log("Editor bundle matches its shared source modules.");
} else {
  await writeFile(path, output);
  console.log("Built tools/editor.html (offline, no runtime dependencies).");
}
