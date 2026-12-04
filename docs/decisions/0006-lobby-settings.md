# 0006 Lobby settings chosen by the host

Status: accepted (2026-12-04)

Games need choices made before they start; Mesélő's first one is the card set
(Christmas, kids, adult, ...). The room state gets a game-defined `settings`
value. Only the host changes it, in the lobby, with the session intent
`configure`; the game checks it (`checkSettings`) and `start` passes it to
`setup`. Every member sees the current settings in the lobby, and anyone may
still start (0005).

Settings live in the room state, not in the `start` intent, so the host's
choice survives a host change and stays for the next game in the same room.
