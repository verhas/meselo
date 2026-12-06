// Something to read while waiting for the others: a quote, a Latin saying,
// a question with its answer... from public/pastime.json.
//
// One text for one wait, and the same text on every waiting screen, so the
// players can talk about it. Nothing is sent for this: each screen shuffles
// the list the same way, seeded by the room code, and steps through it with
// the round and its phase. So no text comes twice in a game until all have
// been shown, then the list starts over.
//
// The panel is one element kept across renders: the page is rebuilt on every
// change, but an answer once shown must stay shown.

import { h } from "./h";

type Pastime =
  | { kind: "quote"; text: string; by: string }
  | { kind: "latin"; text: string; meaning: string }
  | { kind: "question"; text: string; answer: string }
  | { kind: "fact"; text: string }
  | { kind: "ponder"; text: string };

/** The phases one waits in, each its own wait. */
const WAITS = ["clue", "submit", "vote"];

let items: Pastime[] | null = null;
let loading: Promise<void> | null = null;
let order: { room: string; list: number[] } | null = null;
/** What the panel shows now: room, round and phase. */
let shown = "";
const panel = h("section", { class: "pastime", "aria-live": "polite" });

/** Fetches the texts once; called early, so they are there when needed. */
export function loadPastimes(): Promise<void> {
  loading ??= fetch(`${import.meta.env.BASE_URL}pastime.json`)
    .then((r) => (r.ok ? r.json() : []))
    .then((list: unknown) => {
      items = Array.isArray(list) ? (list as Pastime[]).filter((x) => x && typeof x.text === "string") : [];
    })
    .catch(() => {
      items = [];
      loading = null; // try again next time
    });
  return loading;
}

/** The panel for this wait: room `code`, `round`, `phase`. */
export function pastimeView(code: string, round: number, phase: string): HTMLElement {
  const key = `${code}/${round}/${phase}`;
  if (key !== shown) {
    shown = key;
    panel.replaceChildren();
    if (items) fill(code, round, phase);
    else void loadPastimes().then(() => shown === key && fill(code, round, phase));
  }
  return panel;
}

function fill(code: string, round: number, phase: string) {
  if (!items || items.length === 0) return;
  if (order?.room !== code) order = { room: code, list: shuffled(items.length, code) };
  const step = Math.max(0, round - 1) * WAITS.length + Math.max(0, WAITS.indexOf(phase));
  panel.replaceChildren(...content(items[order.list[step % items.length]!]!));
}

/** 0..n-1 in an order fixed by `seed`: the same on every screen. */
function shuffled(n: number, seed: string): number[] {
  let x = 2166136261;
  for (const ch of seed) x = Math.imul(x ^ ch.charCodeAt(0), 16777619);
  const rand = () => {
    // mulberry32
    x = (x + 0x6d2b79f5) | 0;
    let t = Math.imul(x ^ (x >>> 15), 1 | x);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const list = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [list[i], list[j]] = [list[j]!, list[i]!];
  }
  return list;
}

function content(p: Pastime): Node[] {
  switch (p.kind) {
    case "quote":
      return [h("p", { class: "label" }, "While you wait"), h("blockquote", null, "“", p.text, "”"), h("p", { class: "by" }, "— ", p.by)];
    case "latin":
      return [h("p", { class: "label" }, "The Romans said"), h("p", { class: "big" }, h("em", null, p.text)), h("p", { class: "by" }, p.meaning)];
    case "question": {
      // Guess together first; anyone can look when the talk runs dry.
      const answer = h("p", { class: "answer" }, p.answer);
      const show: HTMLButtonElement = h(
        "button",
        {
          class: "quiet small",
          onclick: () => {
            answer.classList.add("shown");
            show.remove();
          },
        },
        "Show the answer",
      );
      return [h("p", { class: "label" }, "Quiz"), h("p", { class: "big" }, p.text), show, answer];
    }
    case "fact":
      return [h("p", { class: "label" }, "Did you know?"), h("p", { class: "big" }, p.text)];
    case "ponder":
      return [h("p", { class: "label" }, "Something to talk about"), h("p", { class: "big" }, p.text)];
  }
}
