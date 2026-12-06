# Game state machine

Status: implemented in `games/meselo/src/rules.ts`, 2026-12-05.

This is the game layer: what lives in `RoomState.game` while the room's phase
is `playing`, which intents change it, and how. Everything here runs in the
host's `applyIntent`; the session layer (lobby, presence, admission) is in
[../../../docs/protocol.md](../../../docs/protocol.md).

## Rounds

```mermaid
stateDiagram-v2
    [*] --> clue: start (setup)
    [*] --> waiting: fewer than 3 players
    waiting --> clue: a 3rd player is available
    clue --> submit: tell (storyteller)
    clue --> clue: skip storyteller
    submit --> vote: every player has submitted or was skipped
    vote --> reveal: every player has voted or was skipped
    reveal --> clue: next
    reveal --> waiting: next, fewer than 3 players
```

There is no final round and no target score: the game goes on until the
players stop, that is, until everyone has left the room (session layer).

| Phase | Who acts | What they do | The phase ends when |
|---|---|---|---|
| `waiting` | – | "Waiting for players" | 3 players are online and seated |
| `clue` | storyteller | picks a card from their hand, says the clue on the call, optionally types it | the storyteller tells |
| `submit` | the round's other players | each gives one card from their hand that fits the clue (two cards in a 3-player round) | all of them have submitted |
| `vote` | the round's other players | each votes for the card they think is the storyteller's, not their own | all of them have voted |
| `reveal` | anyone | sees whose card was whose, who voted for what, and the points | someone presses *Next round* |

### Round players

At the start of each round (`clue`), the round's **players** are fixed: the
seated members who are online, in seat order. The storyteller is the next of
them after the previous storyteller. So is the number of cards each player
submits: two if the round starts with 3 players, otherwise one.

Nothing that happens during the round changes that list except skipping. A
member who joins, comes back or is seated again during a round watches it and
plays from the next round. For example, 3 players are in `submit`, Anna has
already given her two cards, and Ben joins: the round finishes as a 3-player
round with two cards each, Ben sees the table like an observer, and at the
next round he gets 6 cards and everyone plays one card.

A round needs at least 3 players. With fewer, the game is `waiting`; the round
starts by itself as soon as a third player comes online, joins or is seated
again.

### Observers

The host can make any member an **observer** and seat them again (session
intent `seat`, [protocol](../../../docs/protocol.md)). An observer sees what
everyone sees (the clue, the table, the votes and points at `reveal`, the
scoreboard) but holds no cards and is not dealt into rounds.

- An observer keeps their score and hand, so being seated again continues
  where they stopped.
- If the current round is waiting for them, making them an observer also
  skips them in it (see below); otherwise the round finishes normally and they
  are left out from the next one.

### Skipping a player

A phase waits for players: the storyteller in `clue`, those who have not
submitted in `submit`, those who have not voted in `vote`. A player the phase
waits for can be skipped (`skip` intent):

| Who may skip | Whom |
|---|---|
| the storyteller | any player the phase waits for, online or not (someone AFK) |
| the host | any player the phase waits for, the storyteller too |
| any round player | a player the phase waits for who is offline |

Every screen shows "Waiting for Anna" (and "(offline)" if so); the screens of
those allowed to skip her show a *Continue without Anna* button.

- **storyteller in `clue`:** the turn passes to the next player; no card is
  spent.
- **player in `submit`:** they sit out this round; their hand stays.
- **player in `vote`:** their card (if submitted) stays on the table, they just
  do not vote.

The number of cards per player stays as fixed at round start. If skipping
leaves no player besides the storyteller during `clue` or `submit`, the round
is abandoned: the cards go back to their owners' hands, nobody scores, and the
next storyteller starts a new round, which the skipped player sits out. In
`vote` the cards are already on the table; if nobody is left to vote, the
round ends with no points.

When the host **removes** a member, they leave the current round the same way
(a submission they made is withdrawn), and their hand goes to the discard
pile.

Going offline alone never skips anyone: a reload or a short network outage
(iOS reports one only after ~5 s) must not cost a turn.

## Scoring

Standard rules, computed when `vote` ends:

- If **all or none** of the voters found the storyteller's card: the
  storyteller gets 0, every voter gets 2.
- **Otherwise:** the storyteller and every voter who found the card get 3.
- **Everyone except the storyteller** gets 1 extra point for each vote on
  their card(s), even if they were skipped in `vote`.

Points belong to the member, so they survive disconnects and returns
(`onMemberReplaced` moves them to the new id). A newcomer starts at 0.

## Cards

- **Hand:** 6 cards. Hands are topped up from the draw pile when a round
  starts, so a player who sat out keeps theirs and a newcomer gets a full hand
  at their first round.
- **Table:** the storyteller's card and the submitted cards, shuffled when
  `vote` begins. Players see slots 1…n; the owners stay hidden until
  `reveal`.
- **Discard pile:** the table goes there when the next round starts. When the
  draw pile runs out, the discard pile is shuffled and becomes the new draw
  pile, so the cards are reused and the game never runs out. With 84 cards
  and 8 players (48 in hands, up to 8 on the table) there are always enough.

## State

```ts
type MeseloState = {
  deck: string;                       // card set id
  drawPile: number[];                 // card numbers, dealt from the end
  discard: number[];
  seats: PlayerId[];                  // seat order; joiners are appended
  observers: PlayerId[];              // seated members made observers by the host
  offline: PlayerId[];                // from onPresenceChange
  hands: Record<PlayerId, number[]>;
  scores: Record<PlayerId, number>;
  round: number;                      // rounds started so far
  storyteller: PlayerId | null;       // the last one while waiting; null before the first
  phase: Phase;
  history: RoundResult[];             // every round that reached reveal, oldest first
};

// Kept when a round reaches reveal, for looking back at any round.
type RoundResult = {
  round: number; storyteller: PlayerId; clue: string | null;
  players: PlayerId[]; table: { card: number; owner: PlayerId }[];
  votes: Record<PlayerId, number>; gained: Record<PlayerId, number>;
  scores: Record<PlayerId, number>;   // totals after the round
};

// clue, submit, vote and reveal also carry the round's
// players: PlayerId[] and perPlayer: 1 | 2
type Phase =
  | { name: "waiting" }
  | { name: "clue" }
  | { name: "submit"; clue: string | null;
      story: number;                              // the storyteller's card
      submitted: Record<PlayerId, number[]> }     // still in the hands
  | { name: "vote"; clue: string | null;
      table: { card: number; owner: PlayerId }[]; // shuffled
      votes: Record<PlayerId, number> }           // player -> table slot
  | { name: "reveal"; clue: string | null;
      table: { card: number; owner: PlayerId }[];
      votes: Record<PlayerId, number>;
      gained: Record<PlayerId, number> };
```

`players` excludes skipped players: skipping removes them from the list.

Everything is in the state, hidden cards included; the UI shows each player
only their own hand and, before `reveal`, neither the owners of the table
cards nor other players' votes (players are friends: hidden, not protected).

## Intents

| Intent | Allowed in | Sender | Effect |
|---|---|---|---|
| `{ type: "tell", card, clue? }` | `clue` | storyteller | card leaves the hand; clue at most 100 characters → `submit` |
| `{ type: "submit", cards }` | `submit` | a round player, not the storyteller | `perPlayer` cards from their hand; may be changed until the phase ends |
| `{ type: "vote", slot }` | `vote` | a round player, not the storyteller | a slot that is not their own card; may be changed until the phase ends |
| `{ type: "skip", player }` | `clue`, `submit`, `vote` | storyteller, host, or any round player | see *Skipping a player* |
| `{ type: "next" }` | `reveal` | the storyteller; anyone seated if the storyteller is offline, an observer or gone (so that nobody ends the talk about the cards by accident) | discards the table, tops up hands, next storyteller → `clue` (or `waiting`) |

Anything else is rejected with a reason the sender's screen shows ("It is not
your turn", "That card is not in your hand", ...).

## The `GameDefinition` hooks

| Hook | Mesélő does |
|---|---|
| `setup(players, rng, settings)` | shuffles the deck, seats the players, picks a random first storyteller, deals 6 each → `clue` |
| `onMemberJoined` | appends a seat with 0 points and an empty hand (filled at their first round); always seated |
| `onMemberReplaced` | renames the player everywhere: seat, hand, score, storyteller, phase; they are online |
| `onPresenceChange` | records it in `offline` (used to pick the next round's players and to allow skipping); skips no one |
| `onSeatChange` | observer: skipped if the phase waits for them, not dealt into later rounds; seated again: plays from the next round |
| `onMemberRemoved` | takes them out of the round, discards their hand, drops seat and score |

Every hook gets the context `{ rng, host }`: a hook may start a round from
`waiting`, which deals and may reshuffle, and `skip` needs to know the host.

## Decided

- **End of the game:** none; play until everyone has left. Used cards are
  reshuffled when the draw pile runs out.
- **Changing your mind:** a submission or vote can be changed until the last
  player acts, since the phase ends at that moment anyway.
- **Three players:** each player submits two cards, hands stay at 6.
- **Observers and AFK players:** the host can make anyone an observer; the
  storyteller (and the host) can skip an online player who does not act.
