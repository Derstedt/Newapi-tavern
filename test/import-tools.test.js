import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import vm from "node:vm";
import { preparePreset } from "../plugin.js";
const root = new URL("../", import.meta.url);
const cli = new URL("../tools/import-preset.mjs", import.meta.url);
function invoke(file, ...args) { return spawnSync(process.execPath, [cli.pathname, file, ...args], { encoding: "utf8" }); }
for (const name of ["native-preset.json", "tavern-static.json"]) {
  test(`example and CLI round-trip: ${name}`, () => {
    const file = new URL(`examples/${name}`, root).pathname;
    const expected = JSON.parse(readFileSync(file, "utf8"));
    const output = invoke(file);
    assert.equal(output.status, 0, output.stderr);
    assert.deepEqual(JSON.parse(output.stdout), expected);
    const config = invoke(file, "--config", "--separate");
    assert.equal(config.status, 0, config.stderr);
    assert.equal(JSON.parse(config.stdout).grouping, "separate");
    assert.ok(preparePreset(JSON.parse(config.stdout)).entries.length > 0);
  });
}
test("CLI handles BOM, raw arrays, malformed JSON, bad flags and missing files", () => {
  const folder = mkdtempSync(join(tmpdir(), "tavern-"));
  try {
    const path = join(folder, "input.json");
    writeFileSync(path, '\uFEFF[{"role":"user","content":"X"}]');
    assert.deepEqual(JSON.parse(invoke(path).stdout), { version: 2, messages: [{ role: "user", content: "X" }] });
    writeFileSync(path, "{");
    assert.equal(invoke(path).status, 1);
    assert.equal(invoke(path, "--typo").status, 1);
    assert.equal(invoke(join(folder, "missing.json")).status, 1);
  } finally { rmSync(folder, { recursive: true }); }
});
test("browser importer runs offline, wraps arrays, rejects ambiguous shapes and never injects HTML", async () => {
  const html = readFileSync(new URL("tools/importer.html", root), "utf8");
  const source = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, { value: "", disabled: true, textContent: "", listeners: {}, addEventListener(event, callback) { this.listeners[event] = callback; }, focus() {}, select() {} });
    return elements.get(id);
  }
  const sandbox = { document: { querySelector: element }, navigator: { clipboard: { async writeText(value) { sandbox.copied = value; } } } };
  vm.runInNewContext(source, sandbox);
  element('#json').value = '[{"role":"user","content":"<img onerror=alert(1)>"}]';
  element('#check').listeners.click();
  assert.equal(element('#copy').disabled, false);
  assert.equal(JSON.parse(element('#json').value).version, 2);
  await element('#copy').listeners.click();
  assert.equal(JSON.parse(sandbox.copied).messages[0].content, '<img onerror=alert(1)>');
  element('#json').value = '{"messages":[],"prompts":[]}';
  element('#check').listeners.click();
  assert.equal(element('#copy').disabled, true);
  assert.match(element('#status').textContent, /读取失败/);
  assert.doesNotMatch(source, /innerHTML|fetch\(/);
  assert.match(html, /default-src 'none'/);
});
