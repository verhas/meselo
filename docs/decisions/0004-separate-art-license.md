# 0004 Separate license for card artwork

Status: accepted (2026-12-04)

Code is MIT. Card artwork is commissioned from Máté and stays all rights
reserved, stated in `games/meselo/public/cards/LICENSE`, so that the public
repository does not imply the art is free to reuse.

Amended 2026-12-04: generalised to card sets. Every set under
`games/meselo/public/decks/<id>/` carries its own `LICENSE` file and a
one-line `license` in `deck.json`; the build refuses a set without them.
Máté's art becomes such a set when it arrives.
