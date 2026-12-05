# Game API (draft)

A game is a plain object implementing `GameDefinition` from `parlor`
(`packages/parlor/src/game.ts`). The library handles networking, presence,
membership and host election ([protocol.md](protocol.md)); the game supplies
pure functions:

- `defaultSettings()` → the settings of a new room (e.g. the first card set)
- `checkSettings(settings)` → the settings the host chose in the lobby, checked
  and typed, or a rejection reason; they arrive as untyped JSON
- `setup(players, rng, settings)` → initial game state for the seated players
- `applyIntent(state, player, intent, rng)` → new state, or a rejection reason
- `onMemberJoined(state, player)` → new state, and whether the newcomer is seated
- `onMemberReplaced(state, from, to)` → new state where player `to` has taken
  over everything of `from` (a returning player on a new device)
- `onPresenceChange(state, player, online)` → new state (e.g. skip an offline
  storyteller)
- `onSeatChange(state, player, seated)` → new state after the host made a
  member an observer or a player again

The functions must be **pure**: they only return a new state. Randomness comes
from `rng`, which the host supplies. The game state must be plain JSON, since
it is broadcast as part of the room state.
