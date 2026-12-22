export type Turn = { source: "Sign" | "Reply"; text: string };

const phrases = new Map([
  ["thankyou", "Thank you"], ["minemy", "Mine / my"], ["hesheit", "He / she / it"],
  ["weus", "We / us"], ["haveto", "Have to"], ["glasswindow", "Window"],
  ["callonphone", "Call on the phone"], ["frenchfries", "French fries"], ["icecream", "Ice cream"],
]);

// Preserve word meanings. Never add a request or intent on the signer's behalf.
export function signText(gloss: string) {
  return phrases.get(gloss) ?? gloss.charAt(0).toUpperCase() + gloss.slice(1);
}

export function decideSign(gloss: string, probability: number, automatic: boolean, draft: string) {
  const text = signText(gloss);
  if (!Number.isFinite(probability) || probability < 0.55 || text.includes("/")) return { action: "suggest", text };
  if (automatic && probability >= 0.8 && !draft.trim()) return { action: "speak", text };
  return { action: "append", text };
}

export function addWord(draft: string, text: string) {
  return [draft.trim(), text.trim()].filter(Boolean).join(" ");
}
