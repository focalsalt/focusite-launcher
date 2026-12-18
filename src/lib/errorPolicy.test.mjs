import test from "node:test";
import assert from "node:assert/strict";
import { ERROR_POLICY } from "./errorPolicy.ts";
import { zhTW } from "../i18n/locales/zh-TW.ts";
import { enUS } from "../i18n/locales/en-US.ts";

// A step code gets "try again" appended at run time, so its own message must not already say so;
// a message that does belongs under stepNoHint.
test("step codes do not already carry a retry hint in their message", () => {
  const bad = Object.entries(ERROR_POLICY)
    .filter(([, policy]) => policy === "step")
    .filter(([code]) => /請|重試|再試/.test(zhTW.errorCodes[code]) || /\b(try|again)\b/i.test(enUS.errorCodes[code]))
    .map(([code]) => code);
  assert.deepEqual(bad, []);
});

// `pnpm test` does not type-check, so this is the runtime twin of the exhaustive Record type.
test("every dictionary error code has exactly one policy entry", () => {
  const policy = Object.keys(ERROR_POLICY).sort();
  assert.deepEqual(policy, Object.keys(zhTW.errorCodes).sort());
  assert.deepEqual(policy, Object.keys(enUS.errorCodes).sort());
});
