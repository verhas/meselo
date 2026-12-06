// Something to read while waiting for the others: a quote, a Latin saying,
// a question with its answer... from public/pastime.json, a new one every
// 10 s, none twice in a game until all have been shown.
//
// The panel is one element kept across renders: the page is rebuilt on every
// change, but the text must not jump, nor the answer hide again.

import { h } from "./h";

type Pastime =
  | { kind: "quote"; text: string; by: string }
  | { kind: "latin"; text: string; meaning: string }
  | { kind: "question"; text: string; answer: string }
  | { kind: "fact"; text: string }
  | { kind: "ponder"; text: string };

const EVERY_MS = 10_000;
/** A question's answer shows after this. */
const ANSWER_MS = 5_000;

let items: Pastime[] | null = null;
let loading: Promise<void> | null = null;
let room = "";
let timer: ReturnType<typeof setInterval> | null = null;
let answerTimer: ReturnType<typeof setTimeout> | undefined;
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

/** The panel for the game `code`; starts changing the text every 10 s. */
export function pastimeView(code: string): HTMLElement {
  if (room !== code) {
    room = code;
    panel.replaceChildren();
  }
  if (!timer) {
    if (!panel.firstChild) void loadPastimes().then(next);
    timer = setInterval(next, EVERY_MS);
  }
  return panel;
}

/** Nobody is waiting: keep the text, stop changing it. */
export function stopPastime() {
  if (timer) clearInterval(timer);
  timer = null;
}

function usedKey() {
  return `meselo:pastime:${room}`;
}

function pick(): Pastime | null {
  if (!items || items.length === 0) return null;
  let used: number[] = [];
  try {
    used = JSON.parse(sessionStorage.getItem(usedKey()) ?? "[]");
  } catch {
    used = [];
  }
  if (used.length >= items.length) used = []; // all shown: start over
  const fresh = items.map((_, i) => i).filter((i) => !used.includes(i));
  const i = fresh[Math.floor(Math.random() * fresh.length)]!;
  sessionStorage.setItem(usedKey(), JSON.stringify([...used, i]));
  return items[i]!;
}

function next() {
  const p = pick();
  if (!p) return;
  clearTimeout(answerTimer);
  panel.replaceChildren(...content(p));
}

function content(p: Pastime): Node[] {
  switch (p.kind) {
    case "quote":
      return [h("p", { class: "label" }, "While you wait"), h("blockquote", null, "“", p.text, "”"), h("p", { class: "by" }, "— ", p.by)];
    case "latin":
      return [h("p", { class: "label" }, "The Romans said"), h("p", { class: "big" }, h("em", null, p.text)), h("p", { class: "by" }, p.meaning)];
    case "question": {
      const answer = h("p", { class: "answer" }, p.answer);
      answerTimer = setTimeout(() => answer.classList.add("shown"), ANSWER_MS);
      return [h("p", { class: "label" }, "Quiz"), h("p", { class: "big" }, p.text), answer];
    }
    case "fact":
      return [h("p", { class: "label" }, "Did you know?"), h("p", { class: "big" }, p.text)];
    case "ponder":
      return [h("p", { class: "label" }, "Something to talk about"), h("p", { class: "big" }, p.text)];
  }
}
