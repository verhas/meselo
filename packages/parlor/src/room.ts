// A member of a room: connects, joins or creates the room, keeps the best
// state, sends intents, and acts as host when it is one (docs/protocol.md).

import type { GameContext, PlayerId, Rng } from "./game";
import { BROKERS, brokerOfCode, type Broker } from "./brokers";
import { deriveRoomKeys, randomBase64Url, seal, unseal } from "./crypto";
import { formatRoomCode, newRoomCode, normalizeRoomCode } from "./link";
import { MqttTransport } from "./mqtt";
import {
  PROTOCOL_VERSION,
  Topics,
  type Envelope,
  type IntentBody,
  type MessageBodies,
  type MessageType,
  type PresenceBody,
  type RoomState,
  type SessionIntent,
} from "./protocol";
import * as session from "./session";
import type { AnyGame } from "./session";
import type { Transport } from "./transport";

export type RoomStatus =
  /** Waiting for the host's answer. */
  | "joining"
  /** Waiting for the host to let us in. */
  | "pending"
  | "member"
  /** The host did not let us in. */
  | "denied"
  /** The host removed us. */
  | "removed"
  /** Someone in the room has our name; choose another and join again. */
  | "name-taken"
  /** The room runs another version of the game. */
  | "incompatible"
  /** We left. */
  | "left";

export type Timing = {
  /** How long a joiner waits for a host before creating the room (§5.2). */
  helloWait: number;
  /** Delay between successive candidates taking over (§7.3). */
  takeoverStep: number;
  /** When an unacknowledged intent or unanswered hello is sent again (§7.1). */
  resend: number;
};

export const DEFAULT_TIMING: Timing = { helloWait: 3_000, takeoverStep: 5_000, resend: 5_000 };

export type KeyValueStore = Pick<Storage, "getItem" | "setItem">;

export type RoomOptions = {
  game: AnyGame;
  /** The user's name, at most 24 characters. */
  name: string;
  /** The room code to join, as typed (a link works too); omit to create a new room. */
  code?: string;
  /** Where the player id lives between visits; default localStorage. */
  storage?: KeyValueStore;
  brokers?: readonly Broker[];
  transport?: (broker: Broker) => Transport;
  timing?: Partial<Timing>;
  rng?: Rng;
};

export type Rejection = { seq: number; reason: string };

type Unacked = { env: Envelope<"intent">; sentAt: number };

const cryptoRng: Rng = () => crypto.getRandomValues(new Uint32Array(1))[0]! / 2 ** 32;

function defaultStorage(): KeyValueStore {
  if (typeof localStorage !== "undefined") return localStorage;
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
}

/** Why a room could not be opened; `message` is fit for the user. */
export class RoomError extends Error {
  constructor(
    readonly kind: "bad-code" | "unreachable",
    message: string,
  ) {
    super(message);
  }
}

export class Room {
  private transport!: Transport;
  private _broker!: Broker;
  private _state: RoomState | null = null;
  private _status: RoomStatus = "joining";
  private _connected = true;
  private seq: number;
  private wasMember = false;
  private wasPending = false;
  private liveHost = false;
  private queued: IntentBody[] = [];
  private unacked: Unacked[] = [];
  private helloSentAt = 0;
  private readonly presence = new Map<PlayerId, boolean>();
  private takeover: { epoch: number; timer: ReturnType<typeof setTimeout> } | null = null;
  private readonly timers: ReturnType<typeof setTimeout>[] = [];
  private inbox: Promise<void> = Promise.resolve();
  private outbox: Promise<void> = Promise.resolve();
  private connects = 0;
  private healedAt = 0;
  private unlisten: (() => void) | null = null;
  private readonly listeners = new Set<(room: Room) => void>();
  private readonly rejectListeners = new Set<(r: Rejection) => void>();

  private constructor(
    private readonly roomCode: string,
    private readonly topicId: string,
    private readonly game: AnyGame,
    private name: string,
    readonly self: PlayerId,
    private readonly key: CryptoKey,
    private readonly storage: KeyValueStore,
    private readonly seqKey: string,
    private readonly timing: Timing,
    private readonly rng: Rng,
  ) {
    this.seq = Number(storage.getItem(seqKey) ?? 0) || 0;
  }

  static async open(options: RoomOptions): Promise<Room> {
    const brokers = options.brokers ?? BROKERS;
    const make = options.transport ?? ((b: Broker) => new MqttTransport(b));
    if (options.code !== undefined) {
      const code = normalizeRoomCode(options.code);
      const broker = code ? brokerOfCode(code, brokers) : undefined;
      if (!code || !broker) throw new RoomError("bad-code", "That is not a room code. It looks like m7k2-x9qd-4tbn.");
      const room = await Room.prepare(options, code);
      try {
        await room.connectTo(make(broker), broker);
      } catch (e) {
        throw new RoomError("unreachable", `Cannot reach the relay of this room (${(e as Error).message})`);
      }
      room.start(false);
      return room;
    }
    const errors: string[] = [];
    for (const broker of brokers) {
      const room = await Room.prepare(options, newRoomCode(broker.code));
      try {
        await room.connectTo(make(broker), broker);
        room.start(true);
        return room;
      } catch (e) {
        errors.push((e as Error).message);
      }
    }
    throw new RoomError("unreachable", `No relay could be reached (${errors.join("; ")})`);
  }

  private static async prepare(options: RoomOptions, code: string): Promise<Room> {
    const keys = await deriveRoomKeys(code);
    const storage = options.storage ?? defaultStorage();
    const idKey = `parlor:${keys.topicId}:id`;
    const self = storage.getItem(idKey) ?? randomBase64Url(8);
    storage.setItem(idKey, self);
    return new Room(
      code,
      keys.topicId,
      options.game,
      session.cleanName(options.name) ?? "?",
      self,
      keys.key,
      storage,
      `parlor:${keys.topicId}:seq`,
      { ...DEFAULT_TIMING, ...options.timing },
      options.rng ?? cryptoRng,
    );
  }

  private async connectTo(transport: Transport, broker: Broker) {
    const will = await seal(this.key, this.envelope("presence", { status: "offline" }, 0));
    await transport.connect({
      roomTopicId: this.topicId,
      clientId: `${this.self}-${randomBase64Url(3)}`,
      will: { topic: Topics.presence(this.self), payload: will },
      onConnect: () => this.onConnected(),
      onDisconnect: () => this.onDisconnected(),
    });
    this.transport = transport;
    this._broker = broker;
  }

  // ------------------------------------------------------------ public API

  /** The room code to share, e.g. "m7k2-x9qd-4tbn"; also the page URL's fragment. */
  get code(): string {
    return formatRoomCode(this.roomCode);
  }

  get state(): RoomState | null {
    return this._state;
  }

  get status(): RoomStatus {
    return this._status;
  }

  get isHost(): boolean {
    return this._state?.host === this.self && this._status === "member";
  }

  get broker(): Broker {
    return this._broker;
  }

  /** False while the relay connection is lost and being re-established. */
  get connected(): boolean {
    return this._connected;
  }

  /** Called after every change of state, status or connection. Returns an unsubscribe function. */
  subscribe(listener: (room: Room) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Called when the host rejects one of our intents. */
  onReject(listener: (r: Rejection) => void): () => void {
    this.rejectListeners.add(listener);
    return () => this.rejectListeners.delete(listener);
  }

  /** A session action (rename, start, admit, ...). */
  session(intent: SessionIntent): void {
    if (intent.type === "rename") this.name = session.cleanName(intent.name) ?? this.name;
    this.sendIntent({ scope: "session", body: intent });
  }

  /** A game action. */
  play(intent: unknown): void {
    this.sendIntent({ scope: "game", body: intent });
  }

  /** Leaves cleanly: tells the others, and clears the room if we are the last one. */
  async leave(): Promise<void> {
    if (this._status === "left") return;
    const last =
      this.isHost && !this._state!.members.some((m) => m.id !== this.self && (this.presence.get(m.id) ?? m.online));
    this.publish(Topics.presence(this.self), "presence", { status: "offline" });
    if (last) this.outbox = this.outbox.then(() => this.transport.publish(Topics.state, new Uint8Array(0), { retain: true, reliable: true }));
    this.dispose();
    this._status = "left";
    await this.outbox;
    await this.transport.close();
    this.emit();
  }

  // ------------------------------------------------------------ start-up

  private start(fresh: boolean) {
    this.listenToPage();
    this.transport.subscribe("#", (topic, payload, retained) => {
      this.inbox = this.inbox
        .then(() => this.receive(topic, payload, retained))
        .catch((e) => console.error("parlor:", e));
    });
    this.announce();
    if (fresh) {
      this.publishState(session.newRoomState(this.game, this.self, this.name));
    } else {
      this.later(this.timing.helloWait, () => {
        if (this.liveHost || this._status === "left") return;
        // Nobody answered: the room is not running. A leftover retained state
        // must lose against ours, hence the higher epoch.
        this._state = null;
        this.publishState(session.newRoomState(this.game, this.self, this.name, (this.retainedEpoch ?? 0) + 1));
      });
    }
    const tick = setInterval(() => this.resend(), Math.max(50, this.timing.resend / 5));
    this.timers.push(tick as unknown as ReturnType<typeof setTimeout>);
  }

  private retainedEpoch: number | null = null;

  private announce() {
    this.publish(Topics.presence(this.self), "presence", { status: "online", name: this.name });
    this.publish(Topics.msg, "hello", { name: this.name });
    this.helloSentAt = Date.now();
  }

  private onConnected() {
    this.connects++;
    if (this.connects > 1 && this.transport) {
      this._connected = true;
      this.announce();
      this.emit();
    }
  }

  /**
   * Browsers slow down timers in hidden tabs and give no hint when the network
   * returns, so retrying waits. Coming back to the page retries at once.
   */
  private listenToPage() {
    if (typeof window === "undefined" || typeof document === "undefined") return;
    const wake = () => {
      if (document.visibilityState === "visible") this.wake();
    };
    window.addEventListener("online", wake);
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", wake);
    this.unlisten = () => {
      window.removeEventListener("online", wake);
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", wake);
    };
  }

  private wake() {
    if (this._status === "left") return;
    if (!this._connected) this.transport.wake?.();
    else this.healPresence();
  }

  /**
   * The room lists us as offline although we are connected: our Last Will
   * arrived after we were back, or our "online" was lost. Say it again.
   */
  private healPresence() {
    const s = this._state;
    if (!s || this.isHost || !this._connected || this._status !== "member") return;
    if (s.members.find((m) => m.id === this.self)?.online !== false) return;
    const now = Date.now();
    if (now - this.healedAt < this.timing.resend) return;
    this.healedAt = now;
    this.publish(Topics.presence(this.self), "presence", { status: "online", name: this.name });
  }

  private onDisconnected() {
    this._connected = false;
    this.emit();
  }

  private later(ms: number, fn: () => void) {
    this.timers.push(setTimeout(fn, ms));
  }

  private dispose() {
    for (const t of this.timers) clearTimeout(t), clearInterval(t);
    if (this.takeover) clearTimeout(this.takeover.timer);
    this.takeover = null;
    this.unlisten?.();
    this.unlisten = null;
  }

  // ------------------------------------------------------------ sending

  private envelope<T extends MessageType>(type: T, body: MessageBodies[T], seq: number): Envelope<T> {
    return { v: PROTOCOL_VERSION, game: this.game.id, gv: this.game.version, from: this.self, seq, type, body };
  }

  private nextSeq(): number {
    this.seq++;
    this.storage.setItem(this.seqKey, String(this.seq));
    return this.seq;
  }

  private publish<T extends MessageType>(topic: string, type: T, body: MessageBodies[T], retain = false) {
    this.publishEnvelope(topic, this.envelope(type, body, this.nextSeq()), retain);
  }

  private publishEnvelope(topic: string, env: Envelope, retain = false) {
    const reliable = env.type === "state" || env.type === "intent";
    this.outbox = this.outbox.then(async () => {
      if (this._status === "left" && env.type !== "presence") return;
      this.transport.publish(topic, await seal(this.key, env), { retain, reliable });
    });
  }

  private sendIntent(body: IntentBody) {
    if (this._status === "left") return;
    if (!this._state || this._status === "joining") {
      this.queued.push(body);
      return;
    }
    const env = this.envelope("intent", body, this.nextSeq());
    this.unacked.push({ env, sentAt: Date.now() });
    this.publishEnvelope(Topics.msg, env);
  }

  private resend() {
    const now = Date.now();
    for (const u of this.unacked) {
      if (now - u.sentAt >= this.timing.resend) {
        u.sentAt = now;
        this.publishEnvelope(Topics.msg, u.env);
      }
    }
    if (this._status === "joining" && this.liveHost && now - this.helloSentAt >= this.timing.resend) this.announce();
    this.healPresence();
  }

  // ------------------------------------------------------------ receiving

  private async receive(topic: string, payload: Uint8Array, retained: boolean) {
    if (this._status === "left") return;
    const env = (await unseal(this.key, payload)) as Envelope | undefined;
    if (!env || typeof env !== "object" || env.v !== PROTOCOL_VERSION || env.game !== this.game.id) return;
    if (typeof env.from !== "string" || typeof env.seq !== "number" || typeof env.body !== "object" || env.body === null) return;
    if (env.gv !== this.game.version) {
      if (env.type === "state") this.setStatus("incompatible");
      return;
    }
    switch (env.type) {
      case "state":
        if (topic === Topics.state) this.onState(env.body as RoomState, retained);
        break;
      case "presence":
        if (topic === Topics.presence(env.from)) this.onPresence(env.from, env.body as PresenceBody);
        break;
      case "hello":
        if (topic === Topics.msg && this.isHost) this.hostApply((s, ctx) => session.onHello(s, env.from, (env.body as { name?: unknown }).name, this.game, ctx), true);
        break;
      case "intent":
        if (topic === Topics.msg && this.isHost) this.onIntent(env.from, env.seq, env.body as IntentBody);
        break;
      case "reject": {
        const r = env.body as { to?: unknown; seq?: unknown; reason?: unknown };
        if (topic === Topics.msg && r.to === this.self && env.from === this._state?.host) {
          for (const l of this.rejectListeners) l({ seq: Number(r.seq), reason: String(r.reason) });
        }
        break;
      }
    }
  }

  private onState(s: RoomState, retained: boolean) {
    if (!Array.isArray(s.members) || !Array.isArray(s.pending) || typeof s.epoch !== "number") return;
    if (retained) this.retainedEpoch = Math.max(this.retainedEpoch ?? 0, s.epoch);
    else if (!this.liveHost) {
      this.liveHost = true;
      // A name clash shows only once a live host answers, possibly with the
      // revision we already have.
      if (this._status === "joining" && this._state) {
        this.updateStatus();
        if (this._status !== "joining") this.emit();
      }
    }
    if (!session.supersedes(s, this._state)) {
      // A rival host from the same epoch that loses: show it our state.
      if (this.isHost && s.host !== this.self && s.epoch === this._state!.epoch) this.publishEnvelope(Topics.state, this.envelope("state", this._state!, this.nextSeq()), true);
      return;
    }
    this.adopt(s);
  }

  private adopt(s: RoomState) {
    const hostChanged = this._state !== null && this._state.host !== s.host;
    this._state = s;
    if (this.takeover && s.epoch > this.takeover.epoch) {
      clearTimeout(this.takeover.timer);
      this.takeover = null;
    }
    const ack = s.acks[this.self] ?? 0;
    if (this.seq < ack) this.seq = ack;
    this.unacked = this.unacked.filter((u) => u.env.seq > ack);
    if (hostChanged) for (const u of this.unacked) u.sentAt = 0; // resend at the next tick
    this.updateStatus();
    if (this._status === "member" || this._status === "pending") {
      const queued = this.queued;
      this.queued = [];
      for (const body of queued) this.sendIntent(body);
    }
    // The host may have gone while we were not looking.
    if (!this.isHost && this.presence.get(s.host) === false) this.scheduleTakeover();
    this.healPresence();
    this.emit();
  }

  private updateStatus() {
    const s = this._state;
    if (!s || this._status === "incompatible" || this._status === "left") return;
    if (s.members.some((m) => m.id === this.self)) {
      this.wasMember = true;
      this._status = "member";
    } else if (s.pending.some((p) => p.id === this.self)) {
      this.wasPending = true;
      this._status = "pending";
    } else {
      this._status = this.wasMember ? "removed" : this.wasPending ? "denied" : this.nameClash(s) ? "name-taken" : "joining";
    }
  }

  /**
   * Someone online or waiting in the running room has our name (an offline
   * member with it is us coming back). Only a live host's state counts: a
   * leftover one may list people long gone.
   */
  private nameClash(s: RoomState): boolean {
    if (!this.liveHost) return false;
    const same = (n: string) => session.sameName(n, this.name);
    return s.members.some((m) => m.online && same(m.name)) || s.pending.some((p) => p.id !== this.self && same(p.name));
  }

  private setStatus(status: RoomStatus) {
    if (this._status === status) return;
    this._status = status;
    this.emit();
  }

  private onPresence(from: PlayerId, body: PresenceBody) {
    if (body.status !== "online" && body.status !== "offline") return;
    this.presence.set(from, body.status === "online");
    if (this.isHost) {
      if (from !== this.self) this.hostApply((s, ctx) => session.onPresence(s, from, body, this.game, ctx));
      return;
    }
    if (this._state && from === this._state.host) {
      if (body.status === "offline") this.scheduleTakeover();
      else if (this.takeover) {
        clearTimeout(this.takeover.timer);
        this.takeover = null;
      }
    }
  }

  private onIntent(from: PlayerId, seq: number, body: IntentBody) {
    if (body.scope !== "session" && body.scope !== "game") return;
    let reject: string | undefined;
    this.hostApply((s, ctx) => {
      const r = session.onIntent(s, from, seq, body, this.game, ctx);
      reject = r.reject;
      return r.state;
    });
    if (reject) this.publish(Topics.msg, "reject", { to: from, seq, reason: reject });
  }

  // ------------------------------------------------------------ hosting

  /** Applies a change as host; publishes a new revision if it changed anything (or always with `republish`). */
  private hostApply(change: (s: session.Room, ctx: GameContext) => session.Room, republish = false) {
    const s = this._state;
    if (!s || !this.isHost) return;
    const next = change(s, { rng: this.rng, host: this.self });
    if (next !== s) this.publishState(next);
    else if (republish) this.publishEnvelope(Topics.state, this.envelope("state", s, this.nextSeq()), true);
  }

  private publishState(next: RoomState) {
    const s = { ...next, rev: next.rev + 1 };
    this.adopt(s);
    this.publishEnvelope(Topics.state, this.envelope("state", s, this.nextSeq()), true);
  }

  private scheduleTakeover() {
    const s = this._state;
    if (!s || this.takeover || !s.members.some((m) => m.id === this.self)) return;
    const line = session.successors(s, s.host, this.presence);
    const rank = line.indexOf(this.self);
    if (rank < 0) return;
    const epoch = s.epoch;
    const oldHost = s.host;
    const timer = setTimeout(() => {
      this.takeover = null;
      const now = this._state;
      if (!now || now.epoch !== epoch || now.host !== oldHost || this._status === "left") return;
      this.publishState(session.takeOver(now, this.self, this.presence, this.game, this.rng));
    }, rank * this.timing.takeoverStep);
    this.takeover = { epoch, timer };
  }

  private emit() {
    for (const l of this.listeners) l(this);
  }
}
