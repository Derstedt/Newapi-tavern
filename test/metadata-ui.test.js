import assert from "node:assert/strict";
import { test } from "node:test";
import { meta } from "../plugin.js";

test("localized metadata uses printable single-line text required by the host", () => {
  function visit(value, path = "meta") {
    if (!value || typeof value !== "object") return;
    if (Object.hasOwn(value, "en")) {
      for (const [locale, text] of Object.entries(value)) {
        assert.equal(typeof text, "string", `${path}.${locale}`);
        assert(!/[\p{Cc}]/u.test(text), `${path}.${locale} contains a control character`);
      }
    }
    for (const [key, child] of Object.entries(value)) visit(child, `${path}.${key}`);
  }
  visit(meta);
});
