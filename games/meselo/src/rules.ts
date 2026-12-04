import type { GameDefinition } from "parlor";

// Placeholder types; the real ones come with the game protocol design.
export type MeseloState = { phase: "lobby" };
export type MeseloIntent = never;

export const meselo: GameDefinition<MeseloState, MeseloIntent> = {
  id: "meselo",
  version: 1,
  minPlayers: 3,
  maxPlayers: 8,
  setup: () => ({ phase: "lobby" }),
  applyIntent: () => ({ ok: false, reason: "not implemented" }),
  onMemberJoined: (state) => ({ state, seated: false }),
  onMemberReplaced: (state) => state,
  onPresenceChange: (state) => state,
};
