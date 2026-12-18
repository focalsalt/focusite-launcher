import { currentLanguage, dictionaries, type SupportedLanguage } from "../i18n/language.ts";
import type { I18nDictionary } from "../i18n/locales/zh-TW.ts";
import { ERROR_POLICY } from "./errorPolicy.ts";

type ErrorKey = keyof I18nDictionary["errorText"];
type ErrorCode = keyof I18nDictionary["errorCodes"];

/** Error code the backend returns when the user cancelled a job; keep in sync with `CANCELLED_MESSAGE`. */
export const CANCELLED_CODE = "E_CANCELLED";

/** Raw error patterns mapped to short, plain messages. The first match wins. */
const FRIENDLY: [RegExp, ErrorKey][] = [
  [/error sending request|network|dns|connect|connection|offline|unreachable|無法連線/i, "network"],
  [/timed? ?out|逾時/i, "timeout"],
  [/permission|access is denied|拒絕存取|os error 5\b/i, "permission"],
  [/no space|disk full|空間不足/i, "diskFull"],
  [/hash|checksum|sha-?1|validation|verify|corrupt|驗證失敗/i, "corrupt"],
  [/keyring|credential|token|expired|unauthorized|401|403|offline play forbidden/i, "loginExpired"],
  [/http\s*(range|[45]\d\d)|status|server returned|回應錯誤/i, "server"],
  [/signal|webrtc|ice |peer|tunnel/i, "peer"],
  [/serde|json|parse|regex|expected value|invalid (type|value)/i, "badData"],
];

// Rust's `ctx()` helper joins a code and its cause with a full-width colon.
const CODE_PATTERN = /\bE_[A-Z_]+\b[:：]?/g;
const CHINESE = /[\u4e00-\u9fff]/;

function rawMessage(err: unknown): string {
  if (typeof err === "string") return err.trim();
  if (err instanceof Error) return err.message.trim();
  if (err && typeof err === "object" && "message" in err) {
    return String((err as { message: unknown }).message ?? "").trim();
  }
  return "";
}

/** Translates backend text that may be an error code; other text (e.g. a server's own MOTD) is kept. */
export const localizeBackendText = (text: string): string => (/^E_[A-Z_]+/.test(text) ? toUserMessage(text) : text);

export const isCancelled = (err: unknown): boolean => rawMessage(err).includes(CANCELLED_CODE);

/**
 * The message for a backend `E_*` code, or undefined when there is none. With nested codes the last
 * (innermost) one wins.
 */
function codeMessage(raw: string, language: SupportedLanguage): string | undefined {
  const { errorCodes, errorText } = dictionaries[language];
  const code = (raw.match(CODE_PATTERN) ?? [])
    .map((match) => match.replace(/[:：]/, ""))
    .filter((name): name is ErrorCode => Object.hasOwn(errorCodes, name))
    .pop();
  if (!code) return undefined;
  const message = errorCodes[code];
  const detail = raw.replace(CODE_PATTERN, "").trim();
  const separator = language === "zh-TW" ? "：" : ": ";
  const policy = ERROR_POLICY[code];
  if (policy === "data") return detail ? `${message.replace(/[.。]$/, "")}${separator}${detail}` : message;
  if (policy !== "step" && policy !== "stepNoHint") return message; // plain, and any unknown value

  const hit = FRIENDLY.find(([re]) => re.test(detail));
  if (hit) return errorText[hit[1]];
  const readable = language === "zh-TW" && CHINESE.test(detail) && detail.length <= 80;
  const base = readable ? `${message}${separator}${detail}` : message;
  if (policy === "stepNoHint") return base;
  return `${base.replace(/[.。]$/, "")}${language === "zh-TW" ? "。" : ". "}${errorText.retryHint}`;
}

/**
 * Turns anything thrown by `invoke()` / `fetch()` into a short, plain message that is safe to show.
 * Backend codes and known technical errors are rewritten. Short Chinese backend messages are kept for the Chinese UI;
 * anything else falls back to the generic message.
 */
export function toUserMessage(err: unknown, fallback?: string): string {
  const language = currentLanguage();
  const text = dictionaries[language].errorText;
  const raw = rawMessage(err);
  if (raw) {
    const coded = codeMessage(raw, language);
    if (coded) return coded;
    const hit = FRIENDLY.find(([re]) => re.test(raw));
    if (hit) return text[hit[1]];
    if (language === "zh-TW" && CHINESE.test(raw) && raw.length <= 80) return raw;
  }
  return fallback ?? text.generic;
}
