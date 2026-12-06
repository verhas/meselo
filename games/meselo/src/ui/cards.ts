// Card pictures. Image elements are kept and reused across renders, so a
// card already on screen does not flicker or load again.

import type { App } from "../main";
import { cardUrl } from "../decks";
import { cls, h, type Child } from "./h";

const images = new Map<string, HTMLImageElement>();

export function cardImage(deck: string, card: number, large = false): HTMLImageElement {
  const key = `${deck}/${card}/${large}`;
  let img = images.get(key);
  if (!img) {
    img = h("img", { alt: `card ${card}`, loading: large ? "eager" : "lazy", decoding: "async", draggable: false });
    img.src = cardUrl(deck, card);
    images.set(key, img);
  }
  return img;
}

let preloading: string | null = null;

/**
 * Loads every card of a set in the background, a few at a time and at low
 * priority, as soon as the set is known: the game then never waits for a
 * picture. Choosing another set stops it and loads that one instead.
 */
export function preloadDeck(deck: string, count: number) {
  if (preloading === deck || count <= 0) return;
  // The user asked the browser to save data: pictures load when shown.
  if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
  preloading = deck;
  let next = 1;
  const worker = async () => {
    while (preloading === deck && next <= count) {
      const img = cardImage(deck, next++);
      if (img.complete && img.naturalWidth > 0) continue;
      img.fetchPriority = "low";
      img.loading = "eager"; // a lazy picture outside the page would never load
      await img.decode().catch(() => undefined);
    }
  };
  for (let i = 0; i < 3; i++) void worker();
}

export type CardOptions = {
  selected?: boolean;
  disabled?: boolean;
  /** Highlighted (the storyteller's card at reveal). */
  marked?: boolean;
  onpick?: () => void;
  /** Shown over the top of the card (slot number). */
  label?: string;
  /** Shown under the picture. */
  caption?: Child;
};

export function cardView(app: App, deck: string, card: number, o: CardOptions = {}): HTMLElement {
  const zoom = (e: Event) => {
    e.stopPropagation();
    app.zoom = { deck, card };
    app.render();
  };
  return h(
    "figure",
    {
      class: cls("card", o.selected && "selected", o.disabled && "disabled", o.marked && "marked", o.onpick && !o.disabled && "pickable"),
      onclick: o.onpick && !o.disabled ? o.onpick : undefined,
    },
    h(
      "div",
      { class: "picture" },
      cardImage(deck, card),
      o.label && h("span", { class: "label" }, o.label),
      h("button", { class: "magnify", "aria-label": "Show larger", onclick: zoom }, "⤢"),
    ),
    o.caption ? h("figcaption", null, o.caption) : null,
  );
}

export function cardGrid(cards: HTMLElement[], extra = ""): HTMLElement {
  return h("div", { class: cls("cards", extra) }, cards);
}
