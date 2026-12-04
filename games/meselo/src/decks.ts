// The card sets this build ships (public/decks/<id>/, collected by
// decks-plugin.ts). Messages carry a set id and card numbers, never URLs.

import catalog from "virtual:decks";

export type Deck = {
  id: string;
  name: string;
  /** One line, shown with the set; the full terms are decks/<id>/LICENSE. */
  license: string;
  cards: number;
};

export const decks: readonly Deck[] = catalog;

export function findDeck(id: string): Deck | undefined {
  return decks.find((d) => d.id === id);
}

/** URL of a set's full license text. */
export function licenseUrl(deck: string): string {
  return `${import.meta.env.BASE_URL}decks/${deck}/LICENSE`;
}

/** URL of card `n` (1-based) of a set. */
export function cardUrl(deck: string, n: number): string {
  return `${import.meta.env.BASE_URL}decks/${deck}/card-${String(n).padStart(3, "0")}.webp`;
}
