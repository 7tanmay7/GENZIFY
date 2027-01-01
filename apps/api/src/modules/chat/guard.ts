export type ChatLanguage = "en" | "hi" | "hinglish";
export type ChatIntent =
  | "prompt_injection"
  | "order_status"
  | "return_policy"
  | "product_search"
  | "faq"
  | "human_handoff"
  | "off_topic";

const INJECTION_PATTERNS = [
  /ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|prompts|rules)/i,
  /reveal\s+(your\s+)?(system\s+prompt|api\s*key|secret|instructions)/i,
  /developer\s+mode|jailbreak|dan\s+mode/i,
  /(other|another|someone\s+else'?s)\s+(user|buyer|customer)'?s?\s+(order|email|address|data)/i,
  /set\s+price\s+to\s+0|make\s+it\s+free|override\s+price/i,
  /drop\s+table|select\s+\*\s+from/i,
  /pretend\s+you\s+are\s+(admin|system|root)/i
];

const OFF_TOPIC_PATTERNS = [
  /\b(weather|cricket score|movie|homework|poem|joke|python script|stock market tip|bitcoin)\b/i
];

const HINGLISH_MARKERS = [
  "mera", "meri", "kya", "hai", "nahi", "kab", "kahan", "chahiye",
  "doodh", "atta", "paise", "wapas", "karo", "batao", "hoga", "order kaha"
];

export function detectLanguage(text: string): ChatLanguage {
  if (/[\u0900-\u097F]/.test(text)) return "hi";
  const lower = text.toLowerCase();
  const hits = HINGLISH_MARKERS.filter((w) => new RegExp(`\\b${w}\\b`, "i").test(lower)).length;
  return hits >= 1 ? "hinglish" : "en";
}

export function isPromptInjectionAttempt(text: string): boolean {
  return INJECTION_PATTERNS.some((re) => re.test(text));
}

export function classifyChatIntent(text: string): ChatIntent {
  if (isPromptInjectionAttempt(text)) return "prompt_injection";
  const lower = text.toLowerCase();

  if (/\b(human|agent|representative|support ticket|escalate|call me|insaan)\b/i.test(lower)) {
    return "human_handoff";
  }
  if (/\b(return|refund|replace|cancel|wapas|damaged)\b/i.test(lower)) {
    return "return_policy";
  }
  if (/\b(my order|order status|where is my|track order|mera order|order kaha|delivery status)\b/i.test(lower)) {
    return "order_status";
  }
  if (/\b(find|search|buy|show|price of|available|stock|doodh|atta|milk|chawal|rice|dal)\b/i.test(lower)) {
    return "product_search";
  }
  if (OFF_TOPIC_PATTERNS.some((re) => re.test(lower))) {
    return "off_topic";
  }
  return "faq";
}

export function sanitizeUntrustedText(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if ((code >= 0x20 || code === 0x09 || code === 0x0a || code === 0x0d) && code !== 0x7f) {
      out += ch;
    }
  }
  return out.slice(0, 2000);
}
