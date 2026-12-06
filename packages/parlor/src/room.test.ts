import { describe, expect, it } from "vitest";
import { deriveRoomKeys, seal, unseal } from "./crypto";
import type { GameDefinition } from "./game";
import { formatRoomCode, newRoomCode, normalizeRoomCode } from "./link";
import { MemoryHub, type MemoryTransport } from "./memory";
import { Room, RoomError, type KeyValueStore, type RoomStatus } from "./room";
import { supersedes } from "./session";
import type { Broker } from "./brokers";
import type { RoomState } from "./protocol";

/** A tiny game: players add to a shared counter. */
type Counter = { total: number; players: string[]; away: string[]; observers: string[] };
const counter: GameDefinition<Counter, { add: number }, { start: number }> = {
  id: "counter",
  version: 1,
  minPlayers: 2,
  maxPlayers: 4,
  defaultSettings: () => ({ start: 0 }),
  checkSettings: (s) => {
    const start = (s as { start?: unknown })?.start;
    return typeof start === "number" ? { ok: true, settings: { start } } : { ok: false, reason: "start must be a number" };
  },
  setup: (players, _rng, settings) => ({ total: settings.start, players: [...players], away: [], observers: [] }),
  applyIntent: (s, player, intent) => {
    if (!s.players.includes(player)) return { ok: false, reason: "not playing" };
    if (typeof intent?.add !== "number") return { ok: false, reason: "add a number" };
    return { ok: true, state: { ...s, total: s.total + intent.add } };
  },
  onMemberJoined: (s, p) => ({ state: { ...s, players: [...s.players, p] }, seated: true }),
  onMemberReplaced: (s, from, to) => ({ ...s, players: s.players.map((p) => (p === from ? to : p)) }),
  onPresenceChange: (s, p, online) => ({ ...s, away: online ? s.away.filter((x) => x !== p) : [...s.away, p] }),
  onSeatChange: (s, p, seated) => ({ ...s, observers: seated ? s.observers.filter((x) => x !== p) : [...s.observers, p] }),
  onMemberRemoved: (s, p) => ({ ...s, players: s.players.filter((x) => x !== p) }),
};

const BROKER: Broker = { id: "memory", code: "m", name: "memory", url: "memory:" };
const timing = { helloWait: 80, takeoverStep: 80, resend: 100 };

function storage(): KeyValueStore {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
}

type Client = { room: Room; transport: MemoryTransport; store: KeyValueStore };

async function open(hub: MemoryHub, name: string, link?: string, store = storage()): Promise<Client> {
  let transport!: MemoryTransport;
  const room = await Room.open({
    game: counter,
    name,
    code: link,
    storage: store,
    brokers: [BROKER],
    transport: () => (transport = hub.transport()),
    timing,
  });
  return { room, transport, store };
}

/** Resolves when `test` holds for the room, checked after every change and every 10 ms. */
function until(room: Room, test: (r: Room) => boolean, what = "condition", ms = 2_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const check = () => {
      if (!test(room)) return;
      clearTimeout(timer);
      clearInterval(poll);
      stop();
      resolve();
    };
    const timer = setTimeout(() => {
      clearInterval(poll);
      stop();
      reject(new Error(`timeout waiting for ${what}; status ${room.status}, state ${JSON.stringify(room.state)}`));
    }, ms);
    const poll = setInterval(check, 10);
    const stop = room.subscribe(check);
    check();
  });
}

const status = (room: Room, s: RoomStatus) => until(room, (r) => r.status === s, `status ${s}`);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A room with a host and admitted members. */
async function roomOf(hub: MemoryHub, ...names: string[]): Promise<Client[]> {
  const host = await open(hub, names[0]!);
  await status(host.room, "member");
  const clients = [host];
  for (const name of names.slice(1)) {
    const c = await open(hub, name, host.room.code);
    await until(host.room, (r) => !!r.state?.pending.some((p) => p.id === c.room.self), `${name} pending`);
    host.room.session({ type: "admit", player: c.room.self });
    await status(c.room, "member");
    clients.push(c);
  }
  return clients;
}

describe("room codes and crypto", () => {
  it("derives the same topic and key from the same code", async () => {
    const code = newRoomCode("m");
    const a = await deriveRoomKeys(code);
    const b = await deriveRoomKeys(code);
    expect(a.topicId).toBe(b.topicId);
    expect(a.topicId).toHaveLength(16);
    expect(await unseal(b.key, await seal(a.key, { hello: "világ" }))).toEqual({ hello: "világ" });
    const other = await deriveRoomKeys(newRoomCode("m"));
    expect(await unseal(other.key, await seal(a.key, 1))).toBeUndefined();
  });

  it("reads codes the way people type and dictate them", () => {
    const code = newRoomCode("h");
    expect(code).toMatch(/^h[0-9a-hjkmnp-tv-z]{11}$/);
    expect(normalizeRoomCode(formatRoomCode(code))).toBe(code);
    expect(formatRoomCode("m7k2x9qd4tbn")).toBe("m7k2-x9qd-4tbn");
    expect(normalizeRoomCode(" M7K2 X9QD 4TBN ")).toBe("m7k2x9qd4tbn");
    expect(normalizeRoomCode("m7k2-x9qd-4tbO")).toBe("m7k2x9qd4tb0");
    expect(normalizeRoomCode("mIk2-x9qd-4tbL")).toBe("m1k2x9qd4tb1");
    expect(normalizeRoomCode("https://x.github.io/meselo/#m7k2-x9qd-4tbn")).toBe("m7k2x9qd4tbn");
    expect(normalizeRoomCode("m7k2-x9qd")).toBeNull();
    expect(normalizeRoomCode("m7k2-x9qd-4tbu")).toBeNull();
  });

  it("refuses a code that is not one", async () => {
    await expect(Room.open({ game: counter, name: "A", code: "hello", storage: storage(), brokers: [BROKER] })).rejects.toBeInstanceOf(RoomError);
    await expect(Room.open({ game: counter, name: "A", code: "x7k2-x9qd-4tbn", storage: storage(), brokers: [BROKER] })).rejects.toThrow(/not a room code/);
  });
});

describe("state precedence", () => {
  const st = (epoch: number, rev: number, host: string, members: string[]): RoomState =>
    ({ epoch, rev, host, members: members.map((id) => ({ id })) }) as unknown as RoomState;

  it("prefers a higher epoch, then a higher revision", () => {
    expect(supersedes(st(2, 1, "a", ["a"]), st(1, 9, "a", ["a"]))).toBe(true);
    expect(supersedes(st(1, 5, "a", ["a"]), st(1, 4, "a", ["a"]))).toBe(true);
    expect(supersedes(st(1, 4, "a", ["a"]), st(1, 4, "a", ["a"]))).toBe(false);
  });

  it("settles two hosts of one epoch the same way on both sides", () => {
    const a = st(1, 1, "a", ["a"]);
    const b = st(1, 1, "b", ["b"]);
    expect(supersedes(b, a)).not.toBe(supersedes(a, b));
    const x = st(3, 7, "x", ["x", "y"]);
    const y = st(3, 7, "y", ["x", "y"]);
    expect(supersedes(x, y)).toBe(true);
    expect(supersedes(y, x)).toBe(false);
  });
});

describe("room", () => {
  it("creates a room with the creator as host", async () => {
    const hub = new MemoryHub();
    const { room } = await open(hub, "Anna");
    await status(room, "member");
    expect(room.isHost).toBe(true);
    expect(room.state?.members).toEqual([{ id: room.self, name: "Anna", online: true, seated: true }]);
    expect(normalizeRoomCode(room.code)?.[0]).toBe("m");
    await room.leave();
  });

  it("admits, denies and runs a game with rejected intents", async () => {
    const hub = new MemoryHub();
    const [anna, ben] = await roomOf(hub, "Anna", "Ben");
    const cleo = await open(hub, "Cleo", anna!.room.code);
    await status(cleo.room, "pending");
    anna!.room.session({ type: "deny", player: cleo.room.self });
    await status(cleo.room, "denied");

    const rejections: string[] = [];
    ben!.room.onReject((r) => rejections.push(r.reason));
    ben!.room.session({ type: "configure", settings: { start: 10 } });
    anna!.room.session({ type: "configure", settings: { start: 10 } });
    ben!.room.session({ type: "start" });
    await until(ben!.room, () => rejections.length === 2, "start refused");
    expect(rejections).toEqual(["Only the host can do that", "The host starts the game"]);
    anna!.room.session({ type: "start" });
    await until(ben!.room, (r) => r.state?.phase === "playing", "playing");

    ben!.room.play({ add: 5 });
    anna!.room.play({ add: 1 });
    ben!.room.play({ add: "x" });
    await until(anna!.room, (r) => (r.state?.game as Counter | null)?.total === 16, "total 16");
    await until(ben!.room, () => rejections.length === 3, "third rejection");
    expect(rejections[2]).toBe("add a number");
    for (const c of [anna, ben, cleo]) await c!.room.leave();
  });

  it("lets a reloaded member back in without admission, keeping their place", async () => {
    const hub = new MemoryHub();
    const [anna, ben] = await roomOf(hub, "Anna", "Ben");
    const id = ben!.room.self;
    ben!.transport.drop();
    await until(anna!.room, (r) => r.state!.members.find((m) => m.id === id)?.online === false, "Ben offline");
    const again = await open(hub, "Ben", anna!.room.code, ben!.store);
    expect(again.room.self).toBe(id);
    await status(again.room, "member");
    await until(anna!.room, (r) => r.state!.members.find((m) => m.id === id)?.online === true, "Ben online");
    expect(anna!.room.state!.members).toHaveLength(2);
    for (const c of [anna, again]) await c!.room.leave();
  });

  it("hands the game to the next member when the host drops, keeping intents and state", async () => {
    const hub = new MemoryHub();
    const [anna, ben, cleo] = await roomOf(hub, "Anna", "Ben", "Cleo");
    anna!.room.session({ type: "start" });
    await until(cleo!.room, (r) => r.state?.phase === "playing", "playing");
    cleo!.room.play({ add: 3 });
    await until(cleo!.room, (r) => (r.state?.game as Counter).total === 3, "total 3");

    anna!.transport.drop();
    await until(ben!.room, (r) => r.isHost, "Ben hosts");
    await until(cleo!.room, (r) => r.state?.host === ben!.room.self, "Cleo follows Ben");
    expect(ben!.room.state!.epoch).toBe(2);
    expect(ben!.room.state!.members[0]).toMatchObject({ online: false });
    expect((ben!.room.state!.game as Counter).away).toEqual([anna!.room.self]);

    cleo!.room.play({ add: 4 });
    await until(cleo!.room, (r) => (r.state?.game as Counter).total === 7, "total 7");

    // The old host comes back as an ordinary member.
    const back = await open(hub, "Anna", anna!.room.code, anna!.store);
    await status(back.room, "member");
    await until(ben!.room, (r) => r.state!.members[0]!.online, "Anna online");
    expect(back.room.isHost).toBe(false);
    expect(ben!.room.isHost).toBe(true);
    for (const c of [back, ben, cleo]) await c!.room.leave();
  });

  it("gets a member back in place after the connection returns, even with a late Last Will", async () => {
    const hub = new MemoryHub();
    const [anna, ben] = await roomOf(hub, "Anna", "Ben");
    anna!.room.session({ type: "start" });
    await until(ben!.room, (r) => r.state?.phase === "playing", "playing");
    const id = ben!.room.self;
    const benOnline = (online: boolean) => (r: Room) => r.state!.members.find((m) => m.id === id)?.online === online;
    ben!.transport.drop();
    await until(anna!.room, benOnline(false), "Ben offline");
    expect(ben!.room.connected).toBe(false);
    ben!.transport.restore();
    await until(anna!.room, benOnline(true), "Ben online");
    expect(ben!.room.connected).toBe(true);

    // The relay sends Ben's will although Ben is connected: Ben corrects it.
    ben!.transport.lateWill();
    await until(anna!.room, benOnline(false), "Ben marked offline");
    await until(anna!.room, benOnline(true), "Ben online again");
    ben!.room.play({ add: 2 });
    await until(anna!.room, (r) => (r.state?.game as Counter).total === 2, "Ben still plays");
    for (const c of [anna, ben]) await c!.room.leave();
  });

  it("lets a player back in place when they come back with the same name from a new tab", async () => {
    const hub = new MemoryHub();
    const [anna, ben] = await roomOf(hub, "Anna", "Ben");
    anna!.room.session({ type: "start" });
    await until(ben!.room, (r) => r.state?.phase === "playing", "playing");
    ben!.room.play({ add: 2 });
    await until(anna!.room, (r) => (r.state?.game as Counter).total === 2, "total 2");
    const id = ben!.room.self;
    await ben!.room.leave();
    await until(anna!.room, (r) => r.state!.members.find((m) => m.id === id)?.online === false, "Ben offline");

    const again = await open(hub, " ben ", anna!.room.code); // new storage: a new player id
    expect(again.room.self).not.toBe(id);
    await status(again.room, "member"); // without the host doing anything
    const s = anna!.room.state!;
    expect(s.members).toHaveLength(2);
    expect(s.members[1]).toMatchObject({ id: again.room.self, online: true });
    expect((s.game as Counter).players).toEqual([anna!.room.self, again.room.self]);
    expect((s.game as Counter).total).toBe(2);

    // An online member's name does not let anyone in.
    const twin = await open(hub, "Anna", anna!.room.code);
    await status(twin.room, "name-taken");
    for (const c of [anna, again, twin]) await c!.room.leave();
  });

  it("keeps names unique: a second person with a taken name is told to choose another", async () => {
    const hub = new MemoryHub();
    const [anna, ben] = await roomOf(hub, "Anna", "Ben");
    const twin = await open(hub, " anna", anna!.room.code);
    await status(twin.room, "name-taken");
    expect(anna!.room.state!.pending).toHaveLength(0);
    await twin.room.leave();

    // Renaming to a taken name is refused.
    const rejected = new Promise<string>((r) => ben!.room.onReject((x) => r(x.reason)));
    ben!.room.session({ type: "rename", name: "ANNA" });
    expect(await rejected).toMatch(/already called/);
    expect(anna!.room.state!.members.map((m) => m.name)).toEqual(["Anna", "Ben"]);
    for (const c of [anna, ben]) await c!.room.leave();
  });

  it("makes a host that was gone an ordinary member when its connection returns", async () => {
    const hub = new MemoryHub();
    const [anna, ben] = await roomOf(hub, "Anna", "Ben");
    anna!.room.session({ type: "start" });
    await until(ben!.room, (r) => r.state?.phase === "playing", "playing");
    anna!.transport.drop();
    await until(ben!.room, (r) => r.isHost, "Ben hosts");
    anna!.transport.restore();
    await until(anna!.room, (r) => r.state!.host === ben!.room.self, "Anna follows Ben");
    expect(anna!.room.isHost).toBe(false);
    await until(ben!.room, (r) => r.state!.members.every((m) => m.online), "both online");
    anna!.room.play({ add: 5 });
    await until(ben!.room, (r) => (r.state?.game as Counter).total === 5, "Anna plays");
    for (const c of [anna, ben]) await c!.room.leave();
  });

  it("lets the second in line take over when the first is gone too", async () => {
    const hub = new MemoryHub();
    const [anna, ben, cleo] = await roomOf(hub, "Anna", "Ben", "Cleo");
    ben!.transport.drop();
    await sleep(20);
    anna!.transport.drop();
    await until(cleo!.room, (r) => r.isHost, "Cleo hosts");
    await cleo!.room.leave();
  });

  it("starts afresh when the retained state is left over from a finished room", async () => {
    const hub = new MemoryHub();
    const [anna] = await roomOf(hub, "Anna");
    await sleep(30); // let the state reach the relay
    anna!.transport.drop(); // no clean leave, so the retained state stays
    const late = await open(hub, "Dan", anna!.room.code);
    await status(late.room, "member");
    expect(late.room.isHost).toBe(true);
    expect(late.room.state!.epoch).toBe(2);
    expect(late.room.state!.members.map((m) => m.name)).toEqual(["Dan"]);
    await late.room.leave();
  });

  it("lets a returning player on a new device take over an offline member", async () => {
    const hub = new MemoryHub();
    const [anna, ben] = await roomOf(hub, "Anna", "Ben");
    anna!.room.session({ type: "start" });
    await until(ben!.room, (r) => r.state?.phase === "playing", "playing");
    const oldId = ben!.room.self;
    ben!.transport.drop();
    await until(anna!.room, (r) => r.state!.members[1]!.online === false, "Ben offline");
    // Another name, so the host matches them by hand.
    const phone = await open(hub, "Benny", anna!.room.code);
    await until(anna!.room, (r) => r.state!.pending.length === 1, "pending");
    anna!.room.session({ type: "admit", player: phone.room.self, as: oldId });
    await status(phone.room, "member");
    const s = anna!.room.state!;
    expect(s.members.map((m) => m.id)).toEqual([anna!.room.self, phone.room.self]);
    expect((s.game as Counter).players).toEqual([anna!.room.self, phone.room.self]);
    for (const c of [anna, phone]) await c!.room.leave();
  });

  it("removes a member and makes one an observer", async () => {
    const hub = new MemoryHub();
    const [anna, ben, cleo] = await roomOf(hub, "Anna", "Ben", "Cleo");
    anna!.room.session({ type: "start" });
    await until(anna!.room, (r) => r.state?.phase === "playing", "playing");
    anna!.room.session({ type: "seat", player: cleo!.room.self, seated: false });
    anna!.room.session({ type: "remove", player: ben!.room.self });
    await status(ben!.room, "removed");
    await until(cleo!.room, (r) => (r.state?.game as Counter).observers.length === 1 && r.state!.members.length === 2, "observer, Ben gone");
    expect(cleo!.room.state!.members.find((m) => m.id === cleo!.room.self)?.seated).toBe(false);
    expect((cleo!.room.state!.game as Counter).players).toEqual([anna!.room.self, cleo!.room.self]);
    for (const c of [anna, ben, cleo]) await c!.room.leave();
  });

  it("clears the room when the last member leaves cleanly", async () => {
    const hub = new MemoryHub();
    const [anna] = await roomOf(hub, "Anna");
    const link = anna!.room.code;
    await anna!.room.leave();
    const late = await open(hub, "Dan", link);
    await status(late.room, "member");
    expect(late.room.state!.epoch).toBe(1); // no leftover was seen
    await late.room.leave();
  });

  it("uses the next relay when the first is down", async () => {
    const down = new MemoryHub();
    down.down = true;
    const up = new MemoryHub();
    const room = await Room.open({
      game: counter,
      name: "Anna",
      storage: storage(),
      brokers: [BROKER, { ...BROKER, id: "second", code: "h" }],
      transport: (b) => (b.id === "memory" ? down : up).transport(),
      timing,
    });
    await status(room, "member");
    expect(room.broker.id).toBe("second");
    await room.leave();
  });
});
