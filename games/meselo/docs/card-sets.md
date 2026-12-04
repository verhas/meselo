# Card sets

The host chooses the card set in the lobby (session intent `configure`,
[ADR 0006](../../../docs/decisions/0006-lobby-settings.md)). The sets are
whatever directories the build finds; their themes mean nothing to the code.

## Layout

```
games/meselo/public/decks/
  demo/
    deck.json        { "name": "Demo (placeholder art)", "license": "…" }
    LICENSE          the art's full terms
    card-001.webp
    card-002.webp
    ...
  christmas/
    deck.json        { "name": "Christmas", "license": "© …, all rights reserved" }
    LICENSE
    card-001.webp ...
```

- The directory name is the set's id (lowercase letters, digits, `-`); it goes
  into the room state, so do not rename a published set.
- `deck.json` holds the name players see and `license`, a one-line summary of
  the art's terms shown with the set. A directory without `deck.json` is
  ignored.
- `LICENSE` holds the art's full terms. Each set has its own: the repository's
  MIT license covers only the code, never the art.
- AI-generated art keeps its metadata label (IPTC `DigitalSourceType`);
  `deck.sh` preserves XMP when converting.
- Cards are `card-001.webp` onwards, numbered without gaps. Messages and the
  game state carry only the set id and card numbers.

`decks-plugin.ts` reads the directories when Vite starts or builds and gives the
game the list as the module `virtual:decks` (`src/decks.ts`). A set with a
missing `name` or `license`, no `LICENSE` file, or a gap in its numbers fails
the build. In `npm run dev`, a set
added or changed reloads the page.

## Adding a set

Put the source images (PNG or JPEG, any size) in a directory outside `public/`
(`art/<set>/` is gitignored for this), then:

```sh
tools/imagegen/deck.sh art/christmas christmas "Christmas"
```

It converts them to WebP (at most 1024 px, about 100 KB each), numbers them in
file-name order and writes `deck.json`; add `license` to it and a `LICENSE`
file by hand. Files named `*-alt.*` are skipped, so
variants can stay next to the originals.

## In the game state

`settings.deck` is the chosen set. `setup` copies it into the game state with a
shuffled draw pile of card numbers, so a set chosen for the next game does not
change the cards of the running one.
