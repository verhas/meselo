# Architecture

## Goals

- Hobby, non-commercial, session-based: no accounts, no persistence, no scores.
- Players are already on a video/voice call of their choice; the game only
  shows cards and collects choices.
- Zero operated infrastructure: static hosting plus a public relay.
- The networking layer is reusable for other games with the same shape
  (a few players, turn-based, hidden hands, trusted friends).

## Overview

```
GitHub Pages (static)            Public relay (MQTT over wss://)
 ├─ HTML, JS, CSS                  topic per room
 └─ card images                       ▲        ▲        ▲
                                      │        │        │
                                    Host     Player   Player
                                   browser  browser  browser
```

- **Static client.** All logic runs in the browser. Card images are served
  from the same static site; messages carry only card IDs.
- **Relay.** A public MQTT broker accessed over WebSocket. Hidden behind a
  transport interface so it can be replaced (other broker, WebRTC, ...).
- **Host-authoritative.** The room creator is the host. Other clients send
  intents; the host validates them with the game rules and broadcasts the new
  state. If the host leaves, the next player in join order takes over from the
  last broadcast state.
- **Trust model.** Players are friends; the client may hold information the UI
  does not show (e.g. other players' hands). We hide it, we do not protect it.
- **Room link.** `https://<host>/meselo/#<room-id>.<key>`: the fragment never
  reaches any server. The key optionally encrypts messages so the relay
  operator sees only ciphertext.

## Layers

| Layer | Package | Knows about |
|---|---|---|
| Transport | `parlor` | bytes on a room channel |
| Envelope | `parlor` | versioning, sender, sequence, encryption |
| Session | `parlor` | presence, join/leave, host election, state sync |
| Game | `games/<name>` | rules, state, intents, UI |

Only the game layer is game-specific. See [protocol.md](protocol.md) and
[game-api.md](game-api.md).
