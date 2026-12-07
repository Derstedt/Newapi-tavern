import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ingress } from "../plugin.js";
const fixture = JSON.parse(readFileSync(new URL("../fixtures/processor-v2.json", import.meta.url), "utf8"));
for (const example of fixture.cases) {
  test(`host v2 fixture: ${example.name}`, () => assert.deepEqual(ingress(...example.args), example.expected));
}
