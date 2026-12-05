// Session protocol v1 types. See docs/protocol.md.

import type { PlayerId } from "./game";

export const PROTOCOL_VERSION = 1;

export type Envelope<T extends MessageType = MessageType> = {
  v: typeof PROTOCOL_VERSION;
  game: string;
  gv: number;
  from: PlayerId;
  seq: number;
  type: T;
  body: MessageBodies[T];
};

export type MessageBodies = {
  presence: PresenceBody;
  hello: HelloBody;
  intent: IntentBody;
  reject: RejectBody;
  state: RoomState;
};

export type MessageType = keyof MessageBodies;

export type PresenceBody =
  | { status: "online"; name: string }
  | { status: "offline" };

export type HelloBody = { name: string };

export type SessionIntent =
  | { type: "rename"; name: string }
  | { type: "start" }
  /** Host only, in the lobby. Game-defined settings, checked by the game. */
  | { type: "configure"; settings: unknown }
  /** Host only. With `as`, the newcomer replaces that offline member. */
  | { type: "admit"; player: PlayerId; as?: PlayerId }
  /** Host only. */
  | { type: "deny"; player: PlayerId }
  /** Host only. */
  | { type: "remove"; player: PlayerId }
  /** Host only. `false` makes the member an observer, `true` a player again. */
  | { type: "seat"; player: PlayerId; seated: boolean };

export type IntentBody =
  | { scope: "session"; body: SessionIntent }
  | { scope: "game"; body: unknown };

export type RejectBody = { to: PlayerId; seq: number; reason: string };

export type Phase = "lobby" | "playing";

export type Member = {
  id: PlayerId;
  name: string;
  online: boolean;
  seated: boolean;
};

export type RoomState<Game = unknown, Settings = unknown> = {
  epoch: number;
  rev: number;
  host: PlayerId;
  phase: Phase;
  /** Join order; decides host succession. */
  members: Member[];
  /** Waiting for the host to admit them. */
  pending: { id: PlayerId; name: string }[];
  /** Last intent seq processed per member. */
  acks: Record<PlayerId, number>;
  /** Game settings the host chose in the lobby; `start` passes them to setup. */
  settings: Settings;
  /** Game state; null outside "playing". */
  game: Game | null;
};

/** Topic suffixes under parlor/1/<roomTopicId>/. */
export const Topics = {
  msg: "msg",
  state: "state",
  presence: (player: PlayerId) => `presence/${player}`,
} as const;
