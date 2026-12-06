# 0005 Session protocol design

Status: accepted (2026-12-04)

Key choices, detailed in [../protocol.md](../protocol.md):

- One secret in the URL fragment; topic id and AES-GCM key are derived from
  it, so the broker cannot read the room.
- Presence through MQTT Last Will instead of heartbeats.
- Full state broadcast (no diffs), retained on the broker for fast joins but
  not required.
- Host succession by join order, `(epoch, rev)` to pick the winning state.
- Per-sender sequence numbers acknowledged in the state, so intents are
  applied at most once and can be resent safely after a host change.

Amended 2026-12-04:

- Joining requires the host's approval; only the host can admit, deny and
  remove. Anyone can start a game.
- There is no explicit end: a room is over when no member is online.
- Members keep their points across disconnects. `playerId` lives in
  `localStorage`, and the host can admit a newcomer as a returning offline
  member.

Amended 2026-12-06:

- Only the host starts the game (`start` is host-only), like the
  storyteller alone ends a round's reveal in Mesélő: one person decides,
  so nobody starts by accident while others are still arriving.
