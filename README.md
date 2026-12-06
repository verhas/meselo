# Mesélő

A storytelling and guessing party game for friends who are already together on
a video or voice call. One player creates a room at
<https://verhas.github.io/meselo/> and reads out or sends the room code; the
others open the same page and type it in. A storyteller gives a clue for a
picture card, the others try to match it.

No accounts, no server, nothing stored: the game is a static web page, and the
browsers talk to each other through a public relay.

## Repository layout

| Path | What it is |
|---|---|
| `docs/` | Design documentation: architecture, protocol, decision records |
| `packages/parlor/` | Game-independent library: transport, rooms, host-authoritative state sync. Reusable for other games of the same architecture |
| `games/meselo/` | The Mesélő game: rules, UI and card art |
| `games/meselo/public/decks/` | Card sets the host chooses from, one directory each ([card-sets.md](games/meselo/docs/card-sets.md)) |
| `tools/imagegen/` | Scripts that generate placeholder art and turn images into a card set |
| `tools/broker-test/` | Page and CLI that check public MQTT brokers for the features `parlor` needs |

## Development

```sh
npm install
npm run dev      # local dev server for games/meselo
npm run build    # static build into games/meselo/dist
npm run check    # type-check all workspaces
npm test         # unit tests (PARLOR_LIVE=1 in packages/parlor: also against the public brokers)
```

Each browser tab is its own player: the identity lives in the tab
(`sessionStorage`), not in cookies. A reload keeps the player; a new tab, or a
duplicated one, is a new player. The address also names the tab's players
(`#m7k2-x9qd-4tbn/Anna`), so opening it again joins them by name; someone who
gets a copy of it while they play is asked for their own name. Players who share one screen can also play
from the same tab: "Another player at this screen" adds them, and "Hide
screen" covers the cards before the device is passed on. `blank.html` is an
empty page to switch to instead.

## Licenses

- Code: MIT, see [LICENSE](LICENSE).
- Card artwork: all rights reserved by the artist, see
  [games/meselo/public/cards/LICENSE](games/meselo/public/cards/LICENSE).
