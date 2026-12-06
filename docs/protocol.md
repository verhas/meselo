# Session protocol

Status: v1, implemented in `packages/parlor`, 2026-12-05

This is the game-independent part of the protocol, implemented by `parlor`.
Every game built on `parlor` uses it unchanged. Game-specific messages travel
inside it as opaque payloads (see [Game layer](#game-layer)).

TypeScript definitions: `packages/parlor/src/protocol.ts`. Implementation:
`crypto.ts` and `link.ts` (§2), `mqtt.ts` (transport), `session.ts` (the
host's rules, pure functions), `room.ts` (a member: joining, hosting,
takeover, resending). `memory.ts` is an in-memory relay for tests.

## 1. Model in one paragraph

Everyone in a room is a **member**. One member is the **host**: it holds the
authoritative **room state**, applies **intents** sent by members (including
itself) and publishes the new full state after each change. Members detect
each other through **presence** messages; the broker announces a member's
disappearance with an MQTT *Last Will*. When the host disappears, the next
online member in join order becomes host and continues from the last published
state. Everything on the wire is encrypted with a key only the members know.

## 2. Room code, topics and encryption

### 2.1 Room code

```
m7k2-x9qd-4tbn                      shown, read out, typed
https://<user>.github.io/meselo/#m7k2-x9qd-4tbn   the same as a link
```

The creator gets a **room code** and passes it to the others outside the game
(chat, or read out on the call); they type or paste it to join. 12 characters
of Crockford's base32 alphabet (`0-9a-z` without `i l o u`), shown in groups of
four. Reading is forgiving: case, spaces and dashes do not matter, `i` and `l`
count as `1`, `o` as `0`, and a whole link is accepted too.

- The **first character** names the broker from the client's built-in list
  (`m` Mosquitto, `h` HiveMQ, `e` EMQX); the whole room uses it. The creator
  picks the first broker it can reach, so if one is down, a new room uses the
  next. A broker's letter is never reused for a different server.
- The **other 11** are random: 55 bits.

In a link the code is in the URL fragment, so it never reaches GitHub or the
broker. Everything else is derived from the normalized code (lowercase, no
dashes):

| Value | Derivation |
|---|---|
| 48 bytes | PBKDF2-SHA-256(code, salt `"parlor-room-v1"`, 200 000 rounds) |
| `roomTopicId` | base64url of bytes 0–11 (16 characters) |
| `key` | bytes 16–47, AES-GCM-256 |

The broker sees only `roomTopicId`. 55 bits are few enough to dictate but would
be guessable from a topic id with a fast hash; the 200 000 rounds (about 0.1 s
for a member) make trying all codes cost about 2^72 hashes.

### 2.2 Topics

All topics are under `parlor/1/<roomTopicId>/`:

| Topic | Publisher | Retained | Carries |
|---|---|---|---|
| `msg` | any member | no | `hello`, `intent`, `reject` |
| `state` | host | **yes** | `state` |
| `presence/<playerId>` | that member, or the broker via Last Will | no | `presence` |

Retaining `state` lets a joining member draw the screen at once. The protocol
does not depend on it: a broker that does not retain still works, because the
host answers every `hello` with the state.

### 2.3 Wire format

Each MQTT payload is binary:

```
IV (12 random bytes) ‖ AES-GCM ciphertext of UTF-8 JSON envelope
```

A payload that fails to decrypt is silently dropped (wrong room, stale
version, or noise).

### 2.4 MQTT settings

- QoS 1 for `state` and `intent`, QoS 0 for the rest.
- Keepalive 15 s, so the broker fires a Last Will within about 20 s after a
  browser silently drops.
- Clean session; client id = `parlor-<playerId>-<random>` (a reload gets a new
  connection but keeps its `playerId`).

## 3. Identity

- **playerId**: 8 random bytes, base64url. Created on first visit to a room and
  kept under the room's `roomTopicId` in the store the app gives the room
  (`localStorage` by default). Mesélő gives each player in each tab its own
  store in `sessionStorage`, so two tabs are two players and a reload rejoins
  as the same member. A closed tab, another browser or another device is a new
  `playerId`; the host can still match it to the returning member when
  admitting (5.3, `admit`).
- **name**: chosen by the user, at most 24 characters. Mesélő offers the last
  name typed in the browser as a default.

## 4. Envelope

```jsonc
{
  "v": 1,              // session protocol version
  "game": "meselo",    // GameDefinition.id
  "gv": 1,             // GameDefinition.version
  "from": "<playerId>",
  "seq": 17,           // per-sender counter, see 7.1
  "type": "intent",    // one of the message types in section 5
  "body": { }
}
```

Receivers drop envelopes with an unknown `v` or a different `game`. If `gv`
differs from their own, they show "This room uses a different version of the
game, please reload" and take no part in the room.

## 5. Messages

### 5.1 `presence` (topic `presence/<playerId>`)

```jsonc
{ "status": "online", "name": "Péter" }
{ "status": "offline" }
```

- Sent with `online` right after connecting, and again whenever the user
  changes their name.
- The `offline` envelope is prepared at connect time and registered as the MQTT
  Last Will, so the broker sends it if the connection dies.
- A clean leave (closing the room from the UI, `pagehide`) publishes `offline`
  explicitly, because MQTT does not send the Will on a clean disconnect.

Only the host acts on presence; it records it in the state (`members[].online`).

### 5.2 `hello` (topic `msg`)

```jsonc
{ "name": "Péter" }
```

Sent once after connecting. The host answers by republishing the current
`state`. If the sender is not a member, the host first adds it to `pending`
(see 6.2). If no host answers within 3 s, the room is not running: the sender
creates it as host (see 6.1), even if a retained `state` arrived, because a
retained state with no live host is left over from a finished room.

### 5.3 `intent` (topic `msg`)

```jsonc
{ "scope": "session", "body": { "type": "start" } }
{ "scope": "game",    "body": { /* game-defined */ } }
```

A request to change the state. The host's own actions are intents too, sent to
itself through the same code path, so there is only one way state changes.

Session intents:

| `body.type` (sender) | Fields | Effect |
|---|---|---|
| `rename` any member | `name` | changes the member's name |
| `start` any member | – | seats the online members, calls `game.setup` with `settings`, phase → `playing` |
| `configure` host, in `lobby` | `settings` | replaces `settings` after `game.checkSettings` accepts them (e.g. the card set) |
| `admit` host | `player`, `as?` | moves `player` from `pending` to `members`; with `as`, it takes over the offline member `as` instead (returning player on a new device) |
| `deny` host | `player` | drops `player` from `pending` |
| `remove` host | `player` | removes a member |
| `seat` host | `player`, `seated` | makes a member a player (`true`) or an observer (`false`); during `playing` the game is told through `game.onSeatChange` |

The host is whoever holds the role at the moment, including a member who took
over (7.3). Intents from non-members are ignored, except that a pending member
may `rename`. Game intents are validated by `game.applyIntent`.

An **observer** (`seated: false`) stays a member: they receive every state and
see the game as it is shown to everyone, but hold no cards and take no part.
The host can seat them again; what they had before (e.g. points) is up to the
game.

### 5.4 `reject` (topic `msg`)

```jsonc
{ "to": "<playerId>", "seq": 17, "reason": "It is not your turn" }
```

Sent by the host when it rejects an intent. Only the addressee shows it.

### 5.5 `state` (topic `state`, retained)

```jsonc
{
  "epoch": 2,                 // increases on every host change
  "rev": 41,                  // increases on every state change
  "host": "<playerId>",
  "phase": "lobby",           // "lobby" | "playing"
  "members": [                // in join order; this order decides succession
    { "id": "<playerId>", "name": "Péter", "online": true, "seated": true }
  ],
  "pending": [                // waiting for the host to let them in
    { "id": "<playerId>", "name": "Anna" }
  ],
  "acks": { "<playerId>": 17 }, // last intent seq processed per member
  "settings": { "deck": "demo" }, // game-defined, chosen by the host in the lobby
  "game": null                // game state; null outside "playing"
}
```

Always the full state, never a diff: a member that missed messages is repaired
by the next one, and any member can take over as host from it.

## 6. Room lifecycle

### 6.1 Creating a room

A visitor with no room code connects to the first broker in the list that
answers, with a new random code for it, and publishes `state` at once (nobody else can know
a fresh code): itself as host and only member, phase `lobby`, and `settings`
from `game.defaultSettings()`, at `epoch 1`.

A visitor with a code sends `hello` and waits 3 s. On silence it creates the
room the same way, but with an `epoch` one higher than any retained leftover
state it received, so that every later visitor prefers the new room.

### 6.2 Joining

A `hello` from an unknown `playerId` whose name matches an offline member
(ignoring case and surrounding spaces) is that member coming back from a new
tab or device: the host lets them in at once in their place, as with
`admit`/`as` below. A name is not a secret, but the room code is, and parlor
does nothing against cheating among friends.

Names are unique in a room (ignoring case): a `hello` with the name of an
online member or of someone already waiting is ignored, and the newcomer's
client, seeing the clash in the live state, asks for another name (Room
status `name-taken`). `rename` to a taken name is rejected.

Any other `hello` from an unknown `playerId` puts it in `pending`. The host's screen
shows the request; the newcomer sees "Waiting for the host to let you in".
The host answers with a click:

- **Let in**: `admit`. The newcomer is appended to `members`. During
  `playing`, the game seats them through `onMemberJoined` with no history.
- **Let in as a returning player**: `admit` with `as`. Offered when there are
  offline members, for someone who came back under another name. The newcomer's `playerId` replaces the old one everywhere,
  including in the game state (`game.onMemberReplaced`), so they continue with
  their points and seat.
- **Deny**: `deny`.

A pending member that goes offline is dropped from `pending`.

### 6.3 Reconnecting

A known `playerId` (reload, network outage, lunch break in the same browser)
needs no admission: the host flips `online` back to `true`. The member keeps
their seat, points and everything else the game state says about them.

The client reconnects by itself and announces itself again (`presence`
online, `hello`) after every reconnection. Browsers slow timers down in hidden
tabs, so the client also retries at once when the page becomes visible, gets
focus, or the browser reports the network back. A dead connection that does
not close is noticed by the keepalive, after 20–30 s.

The relay may deliver a member's Last Will after the member is already back,
so the host marks a connected member offline. A member who sees itself
offline in the state while connected publishes `presence` online again, at
most once per resend interval.

### 6.4 Leaving

On `offline` presence the host sets `online: false` and calls
`game.onPresenceChange`. It does not remove the member: they may come back
with their points. Only the host's `remove` deletes a member.

### 6.5 Ending

A game runs until everybody has left: when no member is online, the room is
over. Nobody answers a later `hello`, so a visitor of the old link starts a
fresh room (5.2) with no points. The last host clears the retained `state`
(empty retained payload) if it leaves cleanly; otherwise the leftover is
ignored as described in 5.2.

## 7. Consistency rules

### 7.1 Intents are applied at most once

- Each member increments `seq` for every envelope it sends.
- The host processes an intent only if `seq > acks[from]`, then sets
  `acks[from] = seq`, whether it applied or rejected the intent.
- After a reload, a member starts its counter at `acks[self] + 1` from the
  first state it receives (it holds back intents until then).
- A member resends an intent that is not acknowledged (`acks[self] < seq`)
  after a host change, or after 5 s. Duplicates are harmless because of the
  rule above.

### 7.2 Which state wins

A member keeps the state with the highest `(epoch, rev)`. Two states with the
same `epoch` but different `host` can appear briefly during a takeover race;
then the host that comes earlier in `members` wins, and the other one steps
down (it stops publishing and becomes a normal member). A member judges this by
the position of each host in both states' `members`, taking the earlier one,
so both sides reach the same verdict; when that ties (two visitors created the
room at the same moment), the smaller `playerId` wins.

### 7.3 Host takeover

1. The host's `offline` presence arrives, or the host's connection is known to
   be gone.
2. Every member computes the **successor**: the first member in `members`
   order, excluding the old host, that is online.
3. The successor publishes the state it holds with `epoch + 1`, `rev + 1`,
   `host = self`, the old host marked offline, and `game.onPresenceChange`
   applied.
4. If no new state arrives within 5 s, the next online member in order takes
   over, then the next after 10 s, and so on.

A former host that comes back sees a higher `epoch` and joins as a normal
member. It does not reclaim the role.

Because the host is the only writer, what happens between the last published
state and the takeover is lost; at most the members resend their unacknowledged
intents (7.1).

## 8. Game layer

`parlor` never looks inside `state.game` or a game intent's `body`. It hands
them to the game's `GameDefinition` (see [game-api.md](game-api.md)):

| Moment | Call |
|---|---|
| `configure` intent | `checkSettings(settings)` |
| `start` intent | `setup(seatedPlayers, rng, settings)` |
| game intent | `applyIntent(game, player, body, ctx)` |
| member joins during `playing` | `onMemberJoined(game, player, ctx)` |
| `admit` with `as` during `playing` | `onMemberReplaced(game, as, player, ctx)` |
| presence changes during `playing` | `onPresenceChange(game, player, online, ctx)` |
| `seat` intent during `playing` | `onSeatChange(game, player, seated, ctx)` |
| `remove` intent during `playing` | `onMemberRemoved(game, player, ctx)` |

`ctx` is `{ rng, host }`, built by the host that applies the change.

Game-specific design (state shape, intents, phases) goes under
`games/<game>/docs/`.

## 9. Limits and non-goals

- No protection against cheating: every member holds the full state.
- Encryption keeps the broker and strangers out; it does not hide anything
  from members.
- Up to about 12 members and states up to a few tens of kilobytes. Larger rooms
  would need state diffs; not planned.
- No persistence beyond the retained `state` on the broker.

## 10. Open questions

- Which public brokers support WebSocket, retained messages and Last Will
  reliably; keep a fallback list in the client.
- Which public brokers go into the built-in list: each must offer `wss://`,
  Last Will and retained messages. To be checked with a small test page.
