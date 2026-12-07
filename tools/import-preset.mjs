#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { preparePreset } from "../plugin.js";

const args = process.argv.slice(2);
const filename = args.shift();
if (!filename || args.some(arg => !["--config", "--separate"].includes(arg) && !arg.startsWith("--order-id="))) {
  console.error("Usage: node tools/import-preset.mjs preset.json [--config] [--separate] [--order-id=100001]");
  process.exitCode = 1;
} else {
  try {
    const parsed = JSON.parse(readFileSync(filename, "utf8").replace(/^\uFEFF/, ""));
    const preset = Array.isArray(parsed) ? { version: 2, messages: parsed } : parsed;
    const config = { source: "json", preset, grouping: args.includes("--separate") ? "separate" : "whole",
      order_id: args.find(arg => arg.startsWith("--order-id="))?.slice("--order-id=".length) ?? "100001" };
    const report = preparePreset(config);
    console.error(`${report.entries.length} active entries; ${config.grouping} processing`);
    for (const warning of report.warnings) console.error(`Warning: ${warning}`);
    console.log(JSON.stringify(args.includes("--config") ? config : preset, null, 2));
  } catch (error) {
    console.error(`Import failed: ${error.message}`);
    process.exitCode = 1;
  }
}
