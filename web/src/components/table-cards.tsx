"use client";
// On phones, tables marked "rtable" show as a list of cards (see globals.css). Each card line needs its column's name,
// so this copies the header text onto every cell as data-label, and keeps doing it as rows come and go.
// Tables that already carry data-label (the shared list pages do it on the server) are left as they are.
import { useEffect } from "react";

function label(root: ParentNode) {
  root.querySelectorAll<HTMLTableElement>("table.rtable").forEach((t) => {
    const heads = [...t.querySelectorAll<HTMLTableCellElement>(":scope > thead > tr:first-child > th")].map((h) => h.textContent?.trim() ?? "");
    if (!heads.length) return;
    t.querySelectorAll<HTMLTableRowElement>(":scope > tbody > tr").forEach((tr) => {
      let col = 0;
      for (const td of tr.cells) {
        if (td.tagName === "TD" && !td.hasAttribute("data-label") && td.colSpan === 1 && col > 0 && heads[col]) td.setAttribute("data-label", heads[col]);
        col += td.colSpan;
      }
    });
  });
}

export function TableCards() {
  useEffect(() => {
    label(document);
    let queued = false;
    const obs = new MutationObserver(() => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; label(document); }); });
    obs.observe(document.body, { childList: true, subtree: true });
    return () => obs.disconnect();
  }, []);
  return null;
}
