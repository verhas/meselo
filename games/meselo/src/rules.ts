import type { GameDefinition, PlayerId, Rng } from "parlor";
import { decks, findDeck } from "./decks";

/** Chosen by the host in the lobby. */
export type MeseloSettings = { deck: string };

// Placeholder types; the rest comes with the game protocol design.
export type MeseloState = {
  phase: "lobby";
  /** The card set of this game (games/meselo/docs/card-sets.md). */
  deck: string;
  /** Card numbers of `deck`, shuffled; cards are dealt from the end. */
  drawPile: number[];
};
export type MeseloIntent = never;

function shuffled(count: number, rng: Rng): number[] {
  const cards = Array.from({ length: count }, (_, i) => i + 1);
  for (let i = cards.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [cards[i], cards[j]] = [cards[j]!, cards[i]!];
  }
  return cards;
}

export const meselo: GameDefinition<MeseloState, MeseloIntent, MeseloSettings> = {
  id: "meselo",
  version: 1,
  minPlayers: 3,
  maxPlayers: 8,
  defaultSettings: () => ({ deck: decks[0]?.id ?? "" }),
  checkSettings: (settings) => {
    const deck = (settings as { deck?: unknown } | null)?.deck;
    if (typeof deck !== "string" || !findDeck(deck)) {
      return { ok: false, reason: "Choose one of the card sets" };
    }
    return { ok: true, settings: { deck } };
  },
  setup: (_players: readonly PlayerId[], rng: Rng, settings: MeseloSettings) => ({
    phase: "lobby",
    deck: settings.deck,
    drawPile: shuffled(findDeck(settings.deck)?.cards ?? 0, rng),
  }),
  applyIntent: () => ({ ok: false, reason: "not implemented" }),
  onMemberJoined: (state) => ({ state, seated: false }),
  onMemberReplaced: (state) => state,
  onPresenceChange: (state) => state,
};
