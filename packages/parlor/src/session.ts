// The host's session rules (docs/protocol.md §5–7) as pure functions. Each
// returns the same state object when nothing changed; the room publishes a
// new revision only for a changed one.

import type { GameContext, GameDefinition, PlayerId, Rng } from "./game";
import type { IntentBody, Member, PresenceBody, RoomState, SessionIntent } from "./protocol";

export const MAX_NAME_LENGTH = 24;

// The session layer never looks inside game state, intents or settings.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyGame = GameDefinition<any, any, any>;
export type Room = RoomState<unknown, unknown>;

export function cleanName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const n = name.trim().replace(/\s+/g, " ");
  return n.length > 0 && n.length <= MAX_NAME_LENGTH ? n : null;
}

export function newRoomState(game: AnyGame, self: PlayerId, name: string, epoch = 1): Room {
  return {
    epoch,
    rev: 1,
    host: self,
    phase: "lobby",
    members: [{ id: self, name, online: true, seated: true }],
    pending: [],
    acks: {},
    settings: game.defaultSettings(),
    game: null,
  };
}

const isMember = (s: Room, p: PlayerId) => s.members.some((m) => m.id === p);
const member = (s: Room, p: PlayerId) => s.members.find((m) => m.id === p);
const updateMember = (s: Room, p: PlayerId, change: Partial<Member>): Room => ({
  ...s,
  members: s.members.map((m) => (m.id === p ? { ...m, ...change } : m)),
});

function setOnline(s: Room, p: PlayerId, online: boolean, game: AnyGame, ctx: GameContext): Room {
  const m = member(s, p);
  if (!m || m.online === online) return s;
  const next = updateMember(s, p, { online });
  if (next.phase !== "playing") return next;
  return { ...next, game: game.onPresenceChange(next.game, p, online, ctx) };
}

/** A `hello`: a member is back online; anyone else waits for admission. */
export function onHello(s: Room, from: PlayerId, name: unknown, game: AnyGame, ctx: GameContext): Room {
  if (isMember(s, from)) return setOnline(s, from, true, game, ctx);
  if (s.pending.some((p) => p.id === from)) return s;
  const clean = cleanName(name) ?? "?";
  // Same name as an offline member: the same person on a new tab or device.
  const returning = s.members.find((m) => !m.online && sameName(m.name, clean));
  if (returning) return replaceMember(s, returning.id, from, clean, game, ctx);
  // Someone here already has the name: ignored; the newcomer sees the clash
  // in the state and picks another name (Room status "name-taken").
  if (nameTaken(s, clean, from)) return s;
  return { ...s, pending: [...s.pending, { id: from, name: clean }] };
}

export const sameName = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/** Names are unique among members (online or not) and those waiting. */
export function nameTaken(s: Pick<Room, "members" | "pending">, name: string, except: PlayerId): boolean {
  return [...s.members, ...s.pending].some((p) => p.id !== except && sameName(p.name, name));
}

/** `to` takes over the member `from`: seat, points and everything else. */
function replaceMember(s: Room, from: PlayerId, to: PlayerId, name: string, game: AnyGame, ctx: GameContext): Room {
  const acks = { ...s.acks };
  delete acks[from];
  let state: Room = {
    ...s,
    pending: s.pending.filter((p) => p.id !== to),
    acks,
    members: s.members.map((m) => (m.id === from ? { ...m, id: to, name, online: true } : m)),
  };
  if (state.phase === "playing") state = { ...state, game: game.onMemberReplaced(state.game, from, to, ctx) };
  return state;
}

export function onPresence(s: Room, from: PlayerId, body: PresenceBody, game: AnyGame, ctx: GameContext): Room {
  if (body.status === "offline") {
    if (s.pending.some((p) => p.id === from)) return { ...s, pending: s.pending.filter((p) => p.id !== from) };
    return setOnline(s, from, false, game, ctx);
  }
  let next = setOnline(s, from, true, game, ctx);
  const name = cleanName(body.name);
  if (name && member(next, from) && member(next, from)!.name !== name && !nameTaken(next, name, from)) next = updateMember(next, from, { name });
  return next;
}

export type IntentOutcome = { state: Room; reject?: string };

/** An intent with its sender's `seq`; applied at most once (§7.1). */
export function onIntent(
  s: Room,
  from: PlayerId,
  seq: number,
  intent: IntentBody,
  game: AnyGame,
  ctx: GameContext,
): IntentOutcome {
  const pending = s.pending.some((p) => p.id === from);
  if (!isMember(s, from) && !pending) return { state: s };
  if (seq <= (s.acks[from] ?? 0)) return { state: s };
  const acked: Room = { ...s, acks: { ...s.acks, [from]: seq } };
  const r = pending
    ? intent.scope === "session" && intent.body?.type === "rename"
      ? sessionIntent(acked, from, intent.body, game, ctx)
      : { state: acked, reject: "Wait until the host lets you in" }
    : intent.scope === "session"
      ? sessionIntent(acked, from, intent.body, game, ctx)
      : gameIntent(acked, from, intent.body, game, ctx);
  return r;
}

function gameIntent(s: Room, from: PlayerId, body: unknown, game: AnyGame, ctx: GameContext): IntentOutcome {
  if (s.phase !== "playing") return { state: s, reject: "The game has not started" };
  const r = game.applyIntent(s.game, from, body, ctx);
  return r.ok ? { state: { ...s, game: r.state } } : { state: s, reject: r.reason };
}

function sessionIntent(s: Room, from: PlayerId, i: SessionIntent, game: AnyGame, ctx: GameContext): IntentOutcome {
  const no = (reason: string): IntentOutcome => ({ state: s, reject: reason });
  const isHost = from === s.host;
  const hostOnly = "Only the host can do that";
  switch (i?.type) {
    case "rename": {
      const name = cleanName(i.name);
      if (!name) return no(`A name has 1 to ${MAX_NAME_LENGTH} characters`);
      if (nameTaken(s, name, from)) return no(`Someone here is already called ${name}`);
      if (isMember(s, from)) return { state: updateMember(s, from, { name }) };
      return { state: { ...s, pending: s.pending.map((p) => (p.id === from ? { ...p, name } : p)) } };
    }

    case "start": {
      if (!isHost) return no("The host starts the game");
      if (s.phase !== "lobby") return no("The game is already running");
      const seated = s.members.filter((m) => m.seated);
      const online = seated.filter((m) => m.online).length;
      if (online < game.minPlayers) return no(`At least ${game.minPlayers} players are needed`);
      if (seated.length > game.maxPlayers) return no(`At most ${game.maxPlayers} players can play`);
      let state = game.setup(seated.map((m) => m.id), ctx.rng, s.settings);
      for (const m of seated) if (!m.online) state = game.onPresenceChange(state, m.id, false, ctx);
      return { state: { ...s, phase: "playing", game: state } };
    }

    case "configure": {
      if (!isHost) return no(hostOnly);
      if (s.phase !== "lobby") return no("Settings can be changed only before the game starts");
      const r = game.checkSettings(i.settings);
      return r.ok ? { state: { ...s, settings: r.settings } } : no(r.reason);
    }

    case "admit": {
      if (!isHost) return no(hostOnly);
      const newcomer = s.pending.find((p) => p.id === i.player);
      if (!newcomer) return no("Nobody with that id is waiting");
      const pending = s.pending.filter((p) => p.id !== i.player);
      if (i.as !== undefined) {
        const old = member(s, i.as);
        if (!old || old.online) return no("Only an offline member can be taken over");
        return { state: replaceMember(s, i.as, newcomer.id, newcomer.name, game, ctx) };
      }
      let seated = true;
      let gameState = s.game;
      if (s.phase === "playing") {
        const r = game.onMemberJoined(s.game, newcomer.id, ctx);
        gameState = r.state;
        seated = r.seated;
      }
      return {
        state: { ...s, pending, game: gameState, members: [...s.members, { id: newcomer.id, name: newcomer.name, online: true, seated }] },
      };
    }

    case "deny": {
      if (!isHost) return no(hostOnly);
      const acks = { ...s.acks };
      delete acks[i.player];
      return { state: { ...s, acks, pending: s.pending.filter((p) => p.id !== i.player) } };
    }

    case "remove": {
      if (!isHost) return no(hostOnly);
      if (i.player === s.host) return no("The host cannot remove themselves");
      if (!isMember(s, i.player)) return no("No such member");
      const acks = { ...s.acks };
      delete acks[i.player];
      let state: Room = { ...s, acks, members: s.members.filter((m) => m.id !== i.player) };
      if (state.phase === "playing") state = { ...state, game: game.onMemberRemoved(state.game, i.player, ctx) };
      return { state };
    }

    case "seat": {
      if (!isHost) return no(hostOnly);
      const m = member(s, i.player);
      if (!m) return no("No such member");
      if (m.seated === !!i.seated) return { state: s };
      let state = updateMember(s, i.player, { seated: !!i.seated });
      if (state.phase === "playing") state = { ...state, game: game.onSeatChange(state.game, i.player, !!i.seated, ctx) };
      return { state };
    }

    default:
      return no("Unknown action");
  }
}

/**
 * Who takes over when `oldHost` is gone (§7.3): online members in join
 * order, the old host excluded. `presence` overrides `online` with what this
 * member has seen since the last state.
 */
export function successors(s: Room, oldHost: PlayerId, presence: ReadonlyMap<PlayerId, boolean> = new Map()): PlayerId[] {
  return s.members
    .filter((m) => m.id !== oldHost && (presence.get(m.id) ?? m.online))
    .map((m) => m.id);
}

/** The state `self` publishes when taking over from `s.host` (the room then bumps `rev`). */
export function takeOver(
  s: Room,
  self: PlayerId,
  presence: ReadonlyMap<PlayerId, boolean>,
  game: AnyGame,
  rng: Rng,
): Room {
  const ctx: GameContext = { rng, host: self };
  let next: Room = { ...s, host: self };
  next = setOnline(next, s.host, false, game, ctx);
  for (const [p, online] of presence) if (p !== s.host) next = setOnline(next, p, online, game, ctx);
  next = setOnline(next, self, true, game, ctx);
  return { ...next, epoch: s.epoch + 1 };
}

/**
 * Whether `incoming` should replace `current` (§7.2): higher (epoch, rev)
 * wins. In the same epoch with two hosts, the host that comes earlier in
 * `members` wins, judged by both states alike so both sides agree; on a tie
 * (two rooms created at once) the smaller id wins.
 */
export function supersedes(incoming: Room, current: Room | null): boolean {
  if (!current) return true;
  if (incoming.epoch !== current.epoch) return incoming.epoch > current.epoch;
  if (incoming.host === current.host) return incoming.rev > current.rev;
  const rank = (id: PlayerId) =>
    Math.min(...[incoming, current].map((s) => {
      const i = s.members.findIndex((m) => m.id === id);
      return i < 0 ? Number.MAX_SAFE_INTEGER : i;
    }));
  const a = rank(incoming.host);
  const b = rank(current.host);
  return a !== b ? a < b : incoming.host < current.host;
}
