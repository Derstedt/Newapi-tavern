"""Real Chromium interaction tests for the offline editor (not production New API E2E)."""
import json
import os
import importlib.metadata
from pathlib import Path
import unittest

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
HTML = (ROOT / "tools/editor.html").read_text(encoding="utf-8")


class EditorBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.playwright = sync_playwright().start()
        executable = os.environ.get("PLAYWRIGHT_CHROMIUM_EXECUTABLE")
        # CI uses Playwright's pinned browser. The local container may provide Chromium.
        options = {"headless": True}
        if executable:
            options["executable_path"] = executable
        cls.browser = cls.playwright.chromium.launch(**options)
        print(f"Chromium {cls.browser.version}; Playwright {importlib.metadata.version('playwright')}")

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()

    def setUp(self):
        self.page = self.browser.new_page(viewport={"width": 1340, "height": 1000}, accept_downloads=True)
        self.errors = []
        self.requests = []
        self.page.on("pageerror", lambda error: self.errors.append(str(error)))
        self.page.on("request", lambda request: self.requests.append(request.url))
        # No web server is needed. set_content renders the exact built single file,
        # retaining its CSP and Worker, without relaxing browser security policies.
        self.page.set_content(HTML, wait_until="load")
        self.wait_preview()

    def tearDown(self):
        self.assertEqual(self.errors, [])
        self.assertFalse(any(url.startswith(("http://", "https://")) for url in self.requests), self.requests)
        self.page.close()

    def wait_preview(self, status=None):
        selector = f'#preview-status[data-status="{status}"]' if status else '#preview-status:not([data-status="pending"])'
        self.page.locator(selector).wait_for(state="visible", timeout=10000)

    def add(self, content="P"):
        index = self.page.locator("article.row").count()
        self.page.locator("#add-entry").click()
        self.page.locator(f"#row-{index}-content").fill(content)
        self.wait_preview()
        return index

    def absent(self, selector):
        expect(self.page.locator(selector)).to_have_count(0)

    def output(self):
        self.wait_preview()
        return json.loads(self.page.locator("#preview-after").inner_text())

    def import_value(self, value, name="preset.json"):
        content = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
        self.page.locator("#import-file").set_input_files({"name": name, "mimeType": "application/json", "buffer": content.encode("utf-8")})
        expect(self.page.locator("#import-status")).not_to_have_text("正在读取所选文件…")

    def test_01_initial_controls_are_minimal_and_entries_default_to_enabled(self):
        self.absent("#serialization")
        self.absent("#default-depth")
        self.absent("#shared-custom-role")
        self.add()
        expect(self.page.locator("#row-0-enabled")).to_be_checked()
        self.absent("#row-0-override")
        self.assertEqual(len(self.output()["messages"]), 5)

    def test_02_embedding_excludes_array_boundaries_and_hides_api_roles(self):
        self.add()
        self.page.locator("#default-mode").focus()
        self.page.locator("#default-mode").select_option("embed")
        self.wait_preview("success")
        options = self.page.locator("#default-target option").evaluate_all("nodes => nodes.map(node => node.value)")
        self.assertEqual(options, ["system", "user", "assistant", "custom", "regex"])
        expect(self.page.locator("#default-target")).to_have_value("system")
        self.absent("#uniform-role")
        self.absent("#row-0-role")
        self.assertEqual(len(self.output()["messages"]), 4)
        self.assertEqual(self.output()["messages"][0]["content"], "原始系统设定 S\n\nP")
        expect(self.page.locator("#default-mode")).to_be_focused()

    def test_03_format_guide_has_real_json_examples_and_labels_are_only_text(self):
        self.add("正文")
        self.page.locator("#default-mode").select_option("embed")
        for format in ("plain", "labels", "json"):
            self.page.locator("#serialization").select_option(format)
            self.wait_preview("success")
            example = json.loads(self.page.locator("#serialization-example").inner_text())
            self.assertEqual(len(example["messages"]), 1)
            self.assertEqual(example["messages"][0]["role"], "system")
            self.assertEqual(len(self.output()["messages"]), 4)
        self.assertIn('"role": "user"', self.output()["messages"][0]["content"])
        expect(self.page.locator("#row-0-role")).to_be_visible()

    def test_04_custom_separator_is_opt_in_and_whitespace_is_visible(self):
        self.add()
        self.page.locator("#default-mode").select_option("embed")
        self.absent("#separator")
        expect(self.page.locator(".separator-value")).to_contain_text('"\\n\\n"')
        self.page.locator("#separator-style").select_option("custom")
        self.page.locator("#separator").fill(" | ")
        self.wait_preview("success")
        self.assertEqual(self.output()["messages"][0]["content"], "原始系统设定 S | P")
        self.page.locator("#separator-style").select_option("none")
        self.absent("#separator")
        self.wait_preview("success")
        self.assertEqual(self.output()["messages"][0]["content"], "原始系统设定 SP")
        self.page.locator("#separator-style").select_option("custom")
        expect(self.page.locator("#separator")).to_have_value(" | ")

    def test_05_uniform_and_per_entry_custom_roles_are_unambiguous(self):
        self.add()
        self.page.locator("#row-0-role").select_option("assistant")
        self.page.locator("#uniform-role").check()
        self.absent("#row-0-role")
        self.page.locator("#role-override").select_option("custom")
        self.page.locator("#shared-custom-role").fill("developer")
        self.wait_preview("success")
        self.assertEqual(self.output()["messages"][1]["role"], "developer")
        self.page.locator("#uniform-role").uncheck()
        expect(self.page.locator("#row-0-role")).to_have_value("assistant")
        self.page.locator("#row-0-role").select_option("custom")
        self.absent("#row-0-custom-role")
        self.page.locator("#row-0-own-role").check()
        self.absent("#shared-custom-role")
        self.wait_preview("error")
        self.page.locator("#row-0-custom-role").fill("narrator")
        self.wait_preview("success")
        self.assertEqual(self.output()["messages"][1]["role"], "narrator")
        self.page.locator("#row-0-own-role").uncheck()
        self.absent("#row-0-custom-role")
        expect(self.page.locator("#shared-custom-role")).to_have_value("developer")

    def test_06_mixed_modes_use_effective_enabled_rules(self):
        self.add("P")
        self.add("Q")
        self.page.locator("#grouping").select_option("separate")
        self.page.locator("#row-1-override").check()
        self.page.locator("#row-1-mode").select_option("embed")
        expect(self.page.locator("#serialization")).to_be_visible()
        expect(self.page.locator("#default-mode")).to_have_value("relative")
        self.absent("#row-1-role")
        self.page.locator("#row-1-enabled").uncheck()
        self.absent("#serialization")
        self.absent("#row-1-mode")
        self.page.locator("#row-1-enabled").check()
        expect(self.page.locator("#serialization")).to_be_visible()
        self.page.locator("#row-0-override").check()
        self.absent("#default-mode")

    def test_07_depth_only_shows_depth_controls_and_custom_input_on_demand(self):
        self.add()
        self.page.locator("#default-mode").select_option("depth")
        self.absent("#default-target")
        self.absent("#default-side")
        self.absent("#default-pattern")
        self.absent("#serialization")
        self.absent("#default-target-role")
        self.page.locator("#default-depth-role").select_option("custom")
        expect(self.page.locator("#default-target-role")).to_be_visible()
        self.page.locator("#default-depth-role").select_option("user")
        self.absent("#default-target-role")
        self.wait_preview("success")
        self.assertEqual(self.output()["messages"][-1]["content"], "P")

    def test_08_invalid_regex_clears_output_and_switching_target_restores_preview(self):
        self.add()
        self.page.locator("#default-target").select_option("regex")
        self.page.locator("#default-pattern").fill("(")
        self.wait_preview("error")
        expect(self.page.locator("#preview-after")).to_have_text("")
        self.absent("#default-flags")
        self.page.locator("#default-flags-enabled").check()
        expect(self.page.locator("#default-flags")).to_be_visible()
        self.page.locator("#default-target").select_option("user")
        self.absent("#default-pattern")
        self.absent("#default-flags")
        self.wait_preview("success")

    def test_09_import_is_previewed_before_apply_and_never_interprets_html(self):
        payload = '</script><img src="https://invalid.example/x" onerror="alert(1)">'
        self.add("CURRENT")
        self.import_value({"messages": [{"role": "system", "content": payload}]})
        expect(self.page.locator("#row-0-content")).to_have_value("CURRENT")
        expect(self.page.locator("#import-preview-box")).to_be_visible()
        self.assertEqual(self.page.locator("img").count(), 0)
        self.page.locator("#apply-import").click()
        expect(self.page.locator("#row-0-content")).to_have_value(payload)
        self.wait_preview("success")
        self.assertEqual(self.page.locator("img").count(), 0)
        self.assertEqual(self.output()["messages"][1]["content"], payload)

    def test_10_failed_import_and_too_large_file_preserve_current_draft(self):
        self.add("CURRENT")
        self.import_value("{")
        expect(self.page.locator("#apply-import")).to_be_disabled()
        expect(self.page.locator("#import-status")).to_contain_text("JSON 格式错误")
        expect(self.page.locator("#row-0-content")).to_have_value("CURRENT")
        self.import_value("x" * (1024 * 1024 + 1))
        expect(self.page.locator("#import-status")).to_contain_text("超过 1 MiB")
        expect(self.page.locator("#row-0-content")).to_have_value("CURRENT")

    def test_11_downloaded_package_round_trips_active_configuration(self):
        self.add("保存正文")
        self.page.locator("#default-mode").select_option("embed")
        self.page.locator("#serialization").select_option("labels")
        self.wait_preview("success")
        original = self.output()
        with self.page.expect_download() as download:
            self.page.locator("#download-config").click()
        file = download.value
        self.assertEqual(file.suggested_filename, "newapi-tavern-config.json")
        config = json.loads(Path(file.path()).read_text())
        self.assertEqual(config["kind"], "newapi-tavern-config")
        self.page.locator("#row-0-content").fill("CHANGED")
        self.import_value(config)
        expect(self.page.locator("#append-import")).to_be_disabled()
        expect(self.page.locator("#apply-import")).to_have_text("恢复完整配置")
        self.page.locator("#apply-import").click()
        self.wait_preview("success")
        self.assertEqual(self.output(), original)

    def test_12_clipboard_denial_falls_back_to_selected_plain_text(self):
        self.add()
        # about:blank has no usable Clipboard API. No browser permission is bypassed.
        self.page.locator("#copy-config").click()
        expect(self.page.locator("#export-json")).to_be_visible()
        expect(self.page.locator("#export-status")).to_contain_text("手动")
        self.assertEqual(json.loads(self.page.locator("#export-json").input_value())["kind"], "newapi-tavern-config")
        self.page.locator("#row-0-content").fill("NEW")
        expect(self.page.locator("#export-json")).to_be_hidden()
        self.assertEqual(self.page.locator("#export-json").input_value(), "")

    def test_13_ambiguous_tavern_groups_are_selected_explicitly(self):
        value = {"prompts": [{"identifier": "p", "role": "system", "content": "T"}],
                 "prompt_order": [{"character_id": i, "order": [{"identifier": "p", "enabled": True}]} for i in (5, 9)]}
        self.import_value(value)
        expect(self.page.locator("#order-field")).to_be_visible()
        expect(self.page.locator("#apply-import")).to_be_disabled()
        self.page.locator("#import-order").select_option("9")
        expect(self.page.locator("#apply-import")).to_be_enabled()
        self.page.locator("#apply-import").click()
        expect(self.page.locator("#grouping")).to_have_value("separate")
        expect(self.page.locator("#row-0-content")).to_have_value("T")

    def test_14_responses_and_server_history_have_explicit_no_op_explanations(self):
        self.add()
        self.page.locator("#default-mode").select_option("embed")
        self.page.locator("#preview-format").select_option("openai_responses")
        self.wait_preview("success")
        self.assertEqual(self.output()["instructions"], "原始系统设定 S\n\nP")
        self.page.locator("#custom-request").check()
        self.page.locator("#request-json").fill(json.dumps({"input": "continue", "previous_response_id": "resp_1"}))
        self.wait_preview("unchanged")
        expect(self.page.locator("#preview-warnings")).to_contain_text("服务端历史")

    def test_15_long_text_mobile_dark_mode_does_not_overflow(self):
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.page.emulate_media(color_scheme="dark")
        self.add("long" * 2000)
        self.wait_preview("success")
        widths = self.page.evaluate("() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]")
        self.assertLessEqual(widths[0], widths[1] + 1)
        artifact = os.environ.get("EDITOR_SCREENSHOT_DIR")
        if artifact:
            Path(artifact).mkdir(parents=True, exist_ok=True)
            self.page.screenshot(path=str(Path(artifact) / "editor-mobile-dark.png"), full_page=True)

    def test_16_latest_preview_wins_after_rapid_edits(self):
        self.add()
        for content in ("FIRST", "SECOND", "FINAL"):
            self.page.locator("#row-0-content").fill(content)
        self.wait_preview("success")
        self.assertEqual(self.output()["messages"][1]["content"], "FINAL")
        self.assertNotIn("FIRST", self.page.locator("#preview-after").inner_text())

    def test_17_runaway_regex_is_stopped_and_the_page_remains_editable(self):
        self.add()
        self.page.locator("#default-target").select_option("regex")
        self.page.locator("#default-pattern").fill("(a+)+$")
        self.page.locator("#custom-request").check()
        self.page.locator("#request-json").fill(json.dumps({"messages": [{"role": "user", "content": "a" * 40 + "!"}]}))
        self.wait_preview("error")
        expect(self.page.locator("#preview-status")).to_contain_text("已停止计算")
        expect(self.page.locator("#preview-after")).to_have_text("")
        self.page.locator("#default-target").select_option("user")
        self.wait_preview("success")
        self.assertEqual(len(self.output()["messages"]), 2)

    def test_18_maximum_entries_disable_add_and_failed_append_is_atomic(self):
        self.import_value({"messages": [{"role": "user", "content": str(i), "enabled": False} for i in range(512)]})
        self.page.locator("#apply-import").click()
        expect(self.page.locator("#add-entry")).to_be_disabled()
        self.assertEqual(self.page.locator("article.row").count(), 512)
        self.import_value({"messages": [{"role": "user", "content": "EXTRA"}]})
        self.page.locator("#append-import").click()
        expect(self.page.locator("#import-status")).to_contain_text("512")
        self.assertEqual(self.page.locator("article.row").count(), 512)

    def test_19_fixed_boundaries_hide_meaningless_side_and_missing_controls(self):
        self.add()
        for value in ("start", "end"):
            self.page.locator("#default-target").select_option(value)
            self.absent("#default-side")
            self.absent("#default-occurrence")
            self.absent("#default-strict")
            self.wait_preview("success")

    def test_20_invalid_request_clears_preview_without_blocking_config_export(self):
        self.add()
        self.page.locator("#custom-request").check()
        self.page.locator("#request-json").fill("{")
        self.wait_preview("error")
        expect(self.page.locator("#preview-after")).to_have_text("")
        self.page.locator("#copy-config").click()
        expect(self.page.locator("#export-json")).to_be_visible()
        self.page.locator("#custom-request").uncheck()
        self.wait_preview("success")


    def test_21_clipboard_completion_does_not_claim_changed_config_was_copied(self):
        self.add("OLD")
        self.page.evaluate("""() => Object.defineProperty(navigator, 'clipboard', {configurable:true, value:{writeText: () => new Promise(resolve => {window.finishCopy = resolve;})}})""")
        self.page.locator("#copy-config").click()
        self.page.locator("#row-0-content").fill("NEW")
        self.page.evaluate("() => window.finishCopy()")
        expect(self.page.locator("#export-status")).to_contain_text("旧配置")
        expect(self.page.locator("#export-json")).to_be_hidden()


if __name__ == "__main__":
    unittest.main(verbosity=2)
