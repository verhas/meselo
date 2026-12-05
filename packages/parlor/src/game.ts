export type PlayerId = string;

export type Rng = () => number;

export type SettingsResult<Settings> =
  | { ok: true; settings: Settings }
  | { ok: false; reason: string };

/** What the host hands to every game function that runs during play. */
export type GameContext = {
  /** The host's random numbers; the only randomness a game may use. */
  rng: Rng;
  /** The current host, for rules that give the host extra rights. */
  host: PlayerId;
};

export type IntentResult<State> =
  | { ok: true; state: State }
  | { ok: false; reason: string };

/**
 * What a game supplies to parlor. All functions must be pure: they return a
 * new state and touch nothing else, so any member can take over as host from
 * the last published state. See docs/game-api.md.
 */
export interface GameDefinition<State, Intent, Settings = null> {
  /** Stable id, used in the message envelope. */
  readonly id: string;
  /** Version of this game's own state and intents. */
  readonly version: number;
  readonly minPlayers: number;
  readonly maxPlayers: number;
  /** Settings of a new room, before the host changes any (e.g. the card set). */
  defaultSettings(): Settings;
  /** Checks settings the host sent (`configure`); they arrive as untyped JSON. */
  checkSettings(settings: unknown): SettingsResult<Settings>;
  setup(players: readonly PlayerId[], rng: Rng, settings: Settings): State;
  /** `intent` arrives as untyped JSON: check its shape. */
  applyIntent(state: State, player: PlayerId, intent: Intent, ctx: GameContext): IntentResult<State>;
  /** A new member was admitted while the game is running; seat them or not. */
  onMemberJoined(state: State, player: PlayerId, ctx: GameContext): { state: State; seated: boolean };
  /** A returning player was admitted under a new id; move everything of `from` to `to`. */
  onMemberReplaced(state: State, from: PlayerId, to: PlayerId, ctx: GameContext): State;
  /** A seated member went offline or came back. */
  onPresenceChange(state: State, player: PlayerId, online: boolean, ctx: GameContext): State;
  /** The host made a member an observer (`seated` false) or a player again. */
  onSeatChange(state: State, player: PlayerId, seated: boolean, ctx: GameContext): State;
  /** The host removed a member. */
  onMemberRemoved(state: State, player: PlayerId, ctx: GameContext): State;
}
