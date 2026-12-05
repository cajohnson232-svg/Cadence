// Swaps in words (shared by the server pages and the browser).
export type WordItem = { kind: "shift" | "backup"; name: string; label: string };
export type WordTransfer = { item: WordItem; from: string; to: string | null };

/** "Kim, Harper takes your Night GP on Mon, Jan 11", from the point of view of `you` (a participant id) if given. */
export function transferText(t: WordTransfer, names: Map<string, string> | Record<string, string>, you?: string) {
  const get = (id: string) => (names instanceof Map ? names.get(id) : names[id]) ?? "?";
  const what = `${t.item.name}${t.item.kind === "backup" ? " (backup)" : ""} on ${t.item.label}`;
  if (!t.to) return `${t.from === you ? "You give up" : `${get(t.from)} gives up`} ${what}`;
  const taker = t.to === you ? "You take" : `${get(t.to)} takes`;
  return `${taker} ${t.from === you ? "your" : `${get(t.from)}'s`} ${what}`;
}

export const KIND_TEXT: Record<string, string> = {
  "give away": "Someone covers it", "2-way swap": "Two-way swap", "3-way chain": "Three-way chain", "3-way cover": "Three-person cover",
};
