import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { zhTW } from "../i18n/locales/zh-TW.ts";
import { enUS } from "../i18n/locales/en-US.ts";

/** Source files under `path` (relative to this file) whose name passes `keep`; build output and `tests/` are skipped. */
function sources(path, keep) {
  const root = new URL(path, import.meta.url);
  return readdirSync(root, { recursive: true })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => !/(^|\/)(tests|node_modules|target)\//.test(file) && keep(file))
    .map((file) => readFileSync(new URL(file, root), "utf8"));
}

// shortcut: line comments are cut only when preceded by whitespace, and a `#[cfg(test)]` item is cut by counting
// braces (a lone `'{'` char literal inside it would skew the count); upgrade to a real parser if a code is hidden.
const stripComments = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

// Cuts items under any `#[cfg(...)]` that mentions `test` (`test`, `all(test, windows)`, `any(test, ..)`), not `not(test)`.
// Also limits: a `'}'` char literal skews the count; a code only the frontend consumers name still counts as used;
// a code assembled at runtime is not seen.
function dropCfgTest(text) {
  let out = "";
  let at = 0;
  for (const attr of text.matchAll(/#\[cfg\([^\]]*\)\]/g)) {
    if (attr.index < at || !/\btest\b/.test(attr[0]) || /\bnot\s*\(/.test(attr[0])) continue;
    out += text.slice(at, attr.index);
    const open = text.slice(attr.index).search(/[{;]/) + attr.index;
    at = open + 1;
    if (text[open] === "{") for (let depth = 1; depth > 0 && at < text.length; at++) depth += text[at] === "{" ? 1 : text[at] === "}" ? -1 : 0;
  }
  return out + text.slice(at);
}
const rust = (text) => stripComments(dropCfgTest(text));

const used = new Set(
  [
    ...["../../src-tauri/src/", "../../crates/"].flatMap((path) => sources(path, (f) => f.endsWith(".rs")).map(rust)),
    // The policy table and dictionaries name every code, so they would make each one look used.
    ...sources("../", (f) => /\.tsx?$/.test(f) && !/\.test\.|^i18n\/locales\/|^lib\/errorPolicy\.ts$/.test(f)).map(stripComments),
  ].flatMap((text) => text.match(/(?<=["'`])E_[A-Z_]+\b/g) ?? []),
);

test("test-only Rust items are cut, including cfg(all(test, ..)), but cfg(not(test)) is kept", () => {
  const cut = (attr) => dropCfgTest(`${attr}\nmod t { fn f() { "E_FAKE" } }\nfn live() { "E_LIVE" }`);
  for (const attr of ["#[cfg(test)]", "#[cfg(all(test, windows))]", "#[cfg(any(test, unix))]"]) {
    assert.ok(!cut(attr).includes("E_FAKE") && cut(attr).includes("E_LIVE"), attr);
  }
  assert.ok(cut("#[cfg(not(test))]").includes("E_FAKE"));
});

test("every dictionary error code is raised somewhere in the backend or the frontend", () => {
  assert.ok(used.size > 0);
  assert.deepEqual(Object.keys(zhTW.errorCodes).filter((code) => !used.has(code)), []);
  assert.deepEqual(Object.keys(enUS.errorCodes).filter((code) => !used.has(code)), []);
});
