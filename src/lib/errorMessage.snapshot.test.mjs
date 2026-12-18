import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { toUserMessage } from "./errorMessage.ts";
import { zhTW } from "../i18n/locales/zh-TW.ts";

let language = "zh-TW";
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => language } });

const FIXTURE = new URL("./errorMessage.snapshot.json", import.meta.url);
const LANGUAGES = ["zh-TW", "en-US"];

/** Eight inputs per code; the key is the input itself, so it shows in the fixture diff. */
const codeInputs = (code) => [
  code,
  `${code}: boom`,
  `${code}：找不到版本`,
  `${code}: error sending request`,
  `${code}：${"測".repeat(80)}`,
  `${code}：${"測".repeat(81)}`,
  `${code}: boom.`,
  `E_PREPARE_FAILED：${code}：找不到版本`,
];
const GLOBAL_INPUTS = ["E_NOT_IN_DICTIONARY: boom", "boom"];

const inputs = () => [...Object.keys(zhTW.errorCodes).flatMap(codeInputs), ...GLOBAL_INPUTS];

function compute() {
  const out = {};
  for (const lang of LANGUAGES) {
    language = lang;
    for (const input of inputs()) out[`${lang}|${input}`] = toUserMessage(input);
  }
  return out;
}

test("toUserMessage output matches the committed snapshot for every code and input", () => {
  const actual = compute();
  if (process.env.UPDATE_SNAPSHOT === "1") {
    writeFileSync(FIXTURE, `${JSON.stringify(actual, null, 1)}\n`);
    return;
  }
  const expected = JSON.parse(readFileSync(FIXTURE, "utf8"));
  assert.equal(Object.keys(actual).length, Object.keys(zhTW.errorCodes).length * 2 * 8 + 2 * 2);
  assert.deepEqual(Object.keys(expected).sort(), Object.keys(actual).sort());
  assert.deepEqual(actual, expected);
});

test("the readable-detail boundary is locked: 80 characters show, 81 do not", () => {
  language = "zh-TW";
  const [, , , , at80, at81] = codeInputs("E_SPAWN_FAILED");
  assert.notEqual(toUserMessage(at80), toUserMessage(at81));
});
