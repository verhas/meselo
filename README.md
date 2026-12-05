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

To play several seats in one browser, add `?as=2`, `?as=3`, ... to the URL in
each tab: tabs share `localStorage`, so without it they are the same player.

## Licenses

- Code: MIT, see [LICENSE](LICENSE).
- Card artwork: all rights reserved by the artist, see
  [games/meselo/public/cards/LICENSE](games/meselo/public/cards/LICENSE).
