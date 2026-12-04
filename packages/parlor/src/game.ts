export type PlayerId = string;

export type Rng = () => number;

export type SettingsResult<Settings> =
  | { ok: true; settings: Settings }
  | { ok: false; reason: string };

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
  applyIntent(state: State, player: PlayerId, intent: Intent, rng: Rng): IntentResult<State>;
  /** A new member was admitted while the game is running; seat them or not. */
  onMemberJoined(state: State, player: PlayerId): { state: State; seated: boolean };
  /** A returning player was admitted under a new id; move everything of `from` to `to`. */
  onMemberReplaced(state: State, from: PlayerId, to: PlayerId): State;
  /** A seated member went offline or came back. */
  onPresenceChange(state: State, player: PlayerId, online: boolean): State;
}
