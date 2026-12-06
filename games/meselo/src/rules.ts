// The Mesélő rules: a pure state machine run by the host.
// Design: games/meselo/docs/state-machine.md.

import type { GameContext, GameDefinition, IntentResult, PlayerId, Rng } from "parlor";
import { decks, findDeck } from "./decks";

/** Chosen by the host in the lobby. */
export type MeseloSettings = { deck: string };

export const HAND_SIZE = 6;
/** A round needs this many players; with exactly this many, each submits two cards. */
export const MIN_ROUND_PLAYERS = 3;
export const MAX_CLUE_LENGTH = 100;

export type TableCard = { card: number; owner: PlayerId };

type Round = {
  /** The round's players in seat order, the storyteller included; skipping removes. */
  players: PlayerId[];
  /** Cards each player other than the storyteller submits. */
  perPlayer: 1 | 2;
};

export type Phase =
  /** Fewer than 3 players available; a round starts as soon as there are. */
  | { name: "waiting" }
  | ({ name: "clue" } & Round)
  | ({
      name: "submit";
      clue: string | null;
      /** The storyteller's card, already out of their hand. */
      story: number;
      /** Chosen cards; they stay in the hands until `vote` starts. */
      submitted: Record<PlayerId, number[]>;
    } & Round)
  | ({
      name: "vote";
      clue: string | null;
      /** Shuffled; the index is the slot players vote for. */
      table: TableCard[];
      votes: Record<PlayerId, number>;
    } & Round)
  | ({
      name: "reveal";
      clue: string | null;
      table: TableCard[];
      votes: Record<PlayerId, number>;
      /** Points of this round, already added to `scores`. */
      gained: Record<PlayerId, number>;
    } & Round);

/** What happened in a finished round, kept for looking back. */
export type RoundResult = {
  round: number;
  storyteller: PlayerId;
  clue: string | null;
  players: PlayerId[];
  table: TableCard[];
  votes: Record<PlayerId, number>;
  gained: Record<PlayerId, number>;
  /** Totals after the round. */
  scores: Record<PlayerId, number>;
};

export type MeseloState = {
  /** The card set of this game (games/meselo/docs/card-sets.md). */
  deck: string;
  /** Card numbers, dealt from the end. */
  drawPile: number[];
  discard: number[];
  /** Seat order; joiners are appended. */
  seats: PlayerId[];
  /** Seated members the host made observers. */
  observers: PlayerId[];
  /** Seated members who are offline. */
  offline: PlayerId[];
  hands: Record<PlayerId, number[]>;
  scores: Record<PlayerId, number>;
  /** Rounds started so far. */
  round: number;
  /** This round's storyteller, or the last one while `waiting`; null before the first. */
  storyteller: PlayerId | null;
  phase: Phase;
  /** Every round that reached the reveal, oldest first. */
  history: RoundResult[];
};

export type MeseloIntent =
  | { type: "tell"; card: number; clue?: string }
  | { type: "submit"; cards: number[] }
  | { type: "vote"; slot: number }
  | { type: "skip"; player: PlayerId }
  | { type: "next" };

// ---------------------------------------------------------------- helpers

const has = (record: object, key: string) => Object.hasOwn(record, key);
const without = <T>(list: readonly T[], item: T) => list.filter((x) => x !== item);

function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Seated, not observing, online, and not in `exclude`. */
function available(s: MeseloState, exclude: readonly PlayerId[] = []): PlayerId[] {
  return s.seats.filter(
    (p) => !s.observers.includes(p) && !s.offline.includes(p) && !exclude.includes(p),
  );
}

/** The first of `candidates` after `prev` in seat order (from the first seat if `prev` has none). */
function nextAfter(seats: readonly PlayerId[], candidates: readonly PlayerId[], prev: PlayerId): PlayerId {
  const i = seats.indexOf(prev);
  for (let k = 1; k <= seats.length; k++) {
    const p = seats[(i + k) % seats.length]!;
    if (candidates.includes(p)) return p;
  }
  return candidates[0]!;
}

/** Tops the players' hands up to HAND_SIZE, reshuffling the discard pile when the draw pile runs out. */
function deal(s: MeseloState, players: readonly PlayerId[], rng: Rng): MeseloState {
  let drawPile = [...s.drawPile];
  let discard = [...s.discard];
  const hands = { ...s.hands };
  for (const p of players) {
    const hand = [...(hands[p] ?? [])];
    while (hand.length < HAND_SIZE) {
      if (drawPile.length === 0) {
        if (discard.length === 0) break;
        drawPile = shuffle(discard, rng);
        discard = [];
      }
      hand.push(drawPile.pop()!);
    }
    hands[p] = hand;
  }
  return { ...s, drawPile, discard, hands };
}

/** Fixes the next round's players, picks the storyteller and deals → `clue`, or `waiting`. */
function startRound(s: MeseloState, prev: PlayerId | null, rng: Rng, exclude: readonly PlayerId[] = []): MeseloState {
  const players = available(s, exclude);
  if (players.length < MIN_ROUND_PLAYERS) return { ...s, storyteller: prev, phase: { name: "waiting" } };
  const storyteller =
    prev === null ? players[Math.floor(rng() * players.length)]! : nextAfter(s.seats, players, prev);
  return {
    ...deal(s, players, rng),
    round: s.round + 1,
    storyteller,
    phase: { name: "clue", players, perPlayer: players.length === MIN_ROUND_PLAYERS ? 2 : 1 },
  };
}

function tryStart(s: MeseloState, rng: Rng): MeseloState {
  return s.phase.name === "waiting" ? startRound(s, s.storyteller, rng) : s;
}

/** Players the current phase waits for. */
export function waitingFor(s: MeseloState): PlayerId[] {
  const ph = s.phase;
  switch (ph.name) {
    case "clue":
      return s.storyteller ? [s.storyteller] : [];
    case "submit":
      return ph.players.filter((p) => p !== s.storyteller && !has(ph.submitted, p));
    case "vote":
      return ph.players.filter((p) => p !== s.storyteller && !has(ph.votes, p));
    default:
      return [];
  }
}

/** `submit` → `vote` once everyone has submitted. */
function afterSubmit(s: MeseloState, rng: Rng): MeseloState {
  const ph = s.phase;
  if (ph.name !== "submit" || waitingFor(s).length > 0) return s;
  const hands = { ...s.hands };
  const table: TableCard[] = [{ card: ph.story, owner: s.storyteller! }];
  for (const [owner, cards] of Object.entries(ph.submitted)) {
    hands[owner] = (hands[owner] ?? []).filter((c) => !cards.includes(c));
    for (const card of cards) table.push({ card, owner });
  }
  return {
    ...s,
    hands,
    phase: { name: "vote", players: ph.players, perPlayer: ph.perPlayer, clue: ph.clue, table: shuffle(table, rng), votes: {} },
  };
}

/** Points of a finished vote. */
export function score(
  storyteller: PlayerId,
  voters: readonly PlayerId[],
  table: readonly TableCard[],
  votes: Readonly<Record<PlayerId, number>>,
): Record<PlayerId, number> {
  const gained: Record<PlayerId, number> = { [storyteller]: 0 };
  const add = (p: PlayerId, n: number) => (gained[p] = (gained[p] ?? 0) + n);
  const found = voters.filter((p) => table[votes[p]!]?.owner === storyteller);
  for (const p of voters) add(p, 0);
  if (found.length === 0 || found.length === voters.length) {
    for (const p of voters) add(p, 2);
  } else {
    add(storyteller, 3);
    for (const p of found) add(p, 3);
  }
  for (const p of voters) {
    const owner = table[votes[p]!]?.owner;
    if (owner !== undefined && owner !== storyteller) add(owner, 1);
  }
  return gained;
}

/** `vote` → `reveal` once everyone has voted. */
function afterVote(s: MeseloState): MeseloState {
  const ph = s.phase;
  if (ph.name !== "vote" || waitingFor(s).length > 0) return s;
  const voters = ph.players.filter((p) => p !== s.storyteller);
  const gained = score(s.storyteller!, voters, ph.table, ph.votes);
  const scores = { ...s.scores };
  for (const [p, n] of Object.entries(gained)) if (has(scores, p)) scores[p] = scores[p]! + n;
  const result: RoundResult = {
    round: s.round,
    storyteller: s.storyteller!,
    clue: ph.clue,
    players: ph.players,
    table: ph.table,
    votes: ph.votes,
    gained,
    scores,
  };
  return { ...s, scores, history: [...s.history, result], phase: { ...ph, name: "reveal", gained } };
}

/**
 * Takes `player` out of the current round (skip, removal, becoming an
 * observer). If nobody but the storyteller is left, the round is abandoned.
 */
function dropFromRound(s: MeseloState, player: PlayerId, rng: Rng): MeseloState {
  const ph = s.phase;
  if (ph.name === "waiting" || ph.name === "reveal" || !ph.players.includes(player)) return s;
  const players = without(ph.players, player);
  const abandon = (state: MeseloState) => startRound(state, s.storyteller, rng, [player]);

  switch (ph.name) {
    case "clue": {
      if (player !== s.storyteller) {
        return players.length < 2 ? abandon(s) : { ...s, phase: { ...ph, players } };
      }
      // The turn passes on; no card has been spent.
      if (players.length < 2) return startRound(s, player, rng, [player]);
      return { ...s, storyteller: nextAfter(s.seats, players, player), phase: { ...ph, players } };
    }
    case "submit": {
      const submitted = { ...ph.submitted };
      delete submitted[player];
      if (players.filter((p) => p !== s.storyteller).length === 0) {
        // Abandoned: the story card goes back (submissions never left the hands).
        const teller = s.storyteller!;
        const back = has(s.hands, teller)
          ? { ...s, hands: { ...s.hands, [teller]: [...s.hands[teller]!, ph.story] } }
          : { ...s, discard: [...s.discard, ph.story] };
        return abandon(back);
      }
      return afterSubmit({ ...s, phase: { ...ph, players, submitted } }, rng);
    }
    case "vote": {
      const votes = { ...ph.votes };
      delete votes[player];
      return afterVote({ ...s, phase: { ...ph, players, votes } });
    }
  }
}

function addSeat(s: MeseloState, p: PlayerId): MeseloState {
  if (s.seats.includes(p)) return s;
  return {
    ...s,
    seats: [...s.seats, p],
    scores: { ...s.scores, [p]: 0 },
    hands: { ...s.hands, [p]: [] },
  };
}

// ---------------------------------------------------------------- intents

const fail = (reason: string): IntentResult<MeseloState> => ({ ok: false, reason });
const ok = (state: MeseloState): IntentResult<MeseloState> => ({ ok: true, state });
const isCard = (x: unknown): x is number => Number.isInteger(x);

function parseIntent(raw: unknown): MeseloIntent | null {
  if (typeof raw !== "object" || raw === null) return null;
  const i = raw as Record<string, unknown>;
  switch (i.type) {
    case "tell":
      if (!isCard(i.card) || (i.clue !== undefined && typeof i.clue !== "string")) return null;
      return { type: "tell", card: i.card, ...(i.clue !== undefined ? { clue: i.clue as string } : {}) };
    case "submit":
      if (!Array.isArray(i.cards) || !i.cards.every(isCard)) return null;
      return { type: "submit", cards: i.cards };
    case "vote":
      return isCard(i.slot) ? { type: "vote", slot: i.slot } : null;
    case "skip":
      return typeof i.player === "string" ? { type: "skip", player: i.player } : null;
    case "next":
      return { type: "next" };
    default:
      return null;
  }
}

export function applyIntent(s: MeseloState, player: PlayerId, raw: unknown, ctx: GameContext): IntentResult<MeseloState> {
  const intent = parseIntent(raw);
  if (!intent) return fail("Unknown action");
  const ph = s.phase;
  const hand = s.hands[player] ?? [];

  switch (intent.type) {
    case "tell": {
      if (ph.name !== "clue" || player !== s.storyteller) return fail("It is not your turn to tell");
      if (!hand.includes(intent.card)) return fail("That card is not in your hand");
      const clue = intent.clue?.trim() || null;
      if (clue && clue.length > MAX_CLUE_LENGTH) return fail(`The clue can be at most ${MAX_CLUE_LENGTH} characters`);
      return ok({
        ...s,
        hands: { ...s.hands, [player]: without(hand, intent.card) },
        phase: { name: "submit", players: ph.players, perPlayer: ph.perPlayer, clue, story: intent.card, submitted: {} },
      });
    }

    case "submit": {
      if (ph.name !== "submit") return fail("This is not the time to give cards");
      if (player === s.storyteller) return fail("The storyteller does not give another card");
      if (!ph.players.includes(player)) return fail("You are not playing this round");
      const cards = intent.cards;
      if (cards.length !== ph.perPlayer) return fail(ph.perPlayer === 1 ? "Give one card" : "Give two cards");
      if (new Set(cards).size !== cards.length) return fail("Give two different cards");
      if (!cards.every((c) => hand.includes(c))) return fail("That card is not in your hand");
      return ok(afterSubmit({ ...s, phase: { ...ph, submitted: { ...ph.submitted, [player]: [...cards] } } }, ctx.rng));
    }

    case "vote": {
      if (ph.name !== "vote") return fail("This is not the time to vote");
      if (player === s.storyteller) return fail("The storyteller does not vote");
      if (!ph.players.includes(player)) return fail("You are not playing this round");
      const slot = ph.table[intent.slot];
      if (!slot) return fail("There is no such card on the table");
      if (slot.owner === player) return fail("You cannot vote for your own card");
      return ok(afterVote({ ...s, phase: { ...ph, votes: { ...ph.votes, [player]: intent.slot } } }));
    }

    case "skip": {
      const target = intent.player;
      if (!waitingFor(s).includes(target)) return fail("The game is not waiting for them");
      const inRound = "players" in ph && ph.players.includes(player);
      const allowed =
        player === ctx.host || player === s.storyteller || (inRound && s.offline.includes(target));
      if (!allowed) return fail("Only the storyteller or the host can skip a player who is online");
      return ok(dropFromRound(s, target, ctx.rng));
    }

    case "next": {
      if (ph.name !== "reveal") return fail("The round is not over yet");
      if (!s.seats.includes(player)) return fail("Only players can start the next round");
      // The storyteller ends the talk about the cards. Should they be gone,
      // anyone at the table may go on.
      const teller = s.storyteller;
      const tellerHere = teller !== null && s.seats.includes(teller) && !s.offline.includes(teller) && !s.observers.includes(teller);
      if (tellerHere && player !== teller) return fail("The storyteller starts the next round");
      const discard = [...s.discard, ...ph.table.map((t) => t.card)];
      return ok(startRound({ ...s, discard }, s.storyteller, ctx.rng));
    }
  }
}

// ---------------------------------------------------------------- membership

function rename(s: MeseloState, from: PlayerId, to: PlayerId): MeseloState {
  const r = (p: PlayerId) => (p === from ? to : p);
  const keys = <T>(rec: Record<PlayerId, T>) =>
    Object.fromEntries(Object.entries(rec).map(([k, v]) => [r(k), v])) as Record<PlayerId, T>;
  const ph = s.phase;
  let phase: Phase;
  switch (ph.name) {
    case "waiting":
      phase = ph;
      break;
    case "clue":
      phase = { ...ph, players: ph.players.map(r) };
      break;
    case "submit":
      phase = { ...ph, players: ph.players.map(r), submitted: keys(ph.submitted) };
      break;
    case "vote":
      phase = { ...ph, players: ph.players.map(r), table: ph.table.map((t) => ({ ...t, owner: r(t.owner) })), votes: keys(ph.votes) };
      break;
    case "reveal":
      phase = {
        ...ph,
        players: ph.players.map(r),
        table: ph.table.map((t) => ({ ...t, owner: r(t.owner) })),
        votes: keys(ph.votes),
        gained: keys(ph.gained),
      };
      break;
  }
  return {
    ...s,
    seats: s.seats.map(r),
    observers: s.observers.map(r),
    offline: s.offline.map(r),
    hands: keys(s.hands),
    scores: keys(s.scores),
    storyteller: s.storyteller === null ? null : r(s.storyteller),
    phase,
    history: s.history.map((h) => ({
      ...h,
      storyteller: r(h.storyteller),
      players: h.players.map(r),
      table: h.table.map((t) => ({ ...t, owner: r(t.owner) })),
      votes: keys(h.votes),
      gained: keys(h.gained),
      scores: keys(h.scores),
    })),
  };
}

export function setup(players: readonly PlayerId[], rng: Rng, settings: MeseloSettings): MeseloState {
  const cards = findDeck(settings.deck)?.cards ?? 0;
  const initial: MeseloState = {
    deck: settings.deck,
    drawPile: shuffle(Array.from({ length: cards }, (_, i) => i + 1), rng),
    discard: [],
    seats: [...players],
    observers: [],
    offline: [],
    hands: Object.fromEntries(players.map((p) => [p, []])),
    scores: Object.fromEntries(players.map((p) => [p, 0])),
    round: 0,
    storyteller: null,
    phase: { name: "waiting" },
    history: [],
  };
  return startRound(initial, null, rng);
}

export const meselo: GameDefinition<MeseloState, unknown, MeseloSettings> = {
  id: "meselo",
  version: 2,
  minPlayers: MIN_ROUND_PLAYERS,
  maxPlayers: 8,
  defaultSettings: () => ({ deck: decks[0]?.id ?? "" }),
  checkSettings: (settings) => {
    const deck = (settings as { deck?: unknown } | null)?.deck;
    if (typeof deck !== "string" || !findDeck(deck)) {
      return { ok: false, reason: "Choose one of the card sets" };
    }
    return { ok: true, settings: { deck } };
  },
  setup,
  applyIntent,

  onMemberJoined: (s, p, ctx) => ({ state: tryStart(addSeat(s, p), ctx.rng), seated: true }),

  onMemberReplaced: (s, from, to, ctx) => {
    const renamed = rename(s, from, to);
    return tryStart({ ...renamed, offline: without(renamed.offline, to) }, ctx.rng);
  },

  onPresenceChange: (s, p, online, ctx) => {
    if (!s.seats.includes(p)) return s;
    const offline = online ? without(s.offline, p) : s.offline.includes(p) ? s.offline : [...s.offline, p];
    return online ? tryStart({ ...s, offline }, ctx.rng) : { ...s, offline };
  },

  onSeatChange: (s, p, seated, ctx) => {
    if (seated) return tryStart({ ...addSeat(s, p), observers: without(s.observers, p) }, ctx.rng);
    if (!s.seats.includes(p) || s.observers.includes(p)) return s;
    const observing = { ...s, observers: [...s.observers, p] };
    return waitingFor(s).includes(p) ? dropFromRound(observing, p, ctx.rng) : observing;
  },

  onMemberRemoved: (s, p, ctx) => {
    if (!s.seats.includes(p)) return s;
    const out = dropFromRound(s, p, ctx.rng);
    const hands = { ...out.hands };
    const scores = { ...out.scores };
    const discard = [...out.discard, ...(hands[p] ?? [])];
    delete hands[p];
    delete scores[p];
    return {
      ...out,
      seats: without(out.seats, p),
      observers: without(out.observers, p),
      offline: without(out.offline, p),
      hands,
      scores,
      discard,
    };
  },
};
