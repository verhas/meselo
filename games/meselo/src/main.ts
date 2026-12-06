// The app: home page, joining, lobby and game.
//
// Identity lives in the browser tab (sessionStorage), not in cookies or
// localStorage: two tabs are two players, and a reload keeps the player.
// One tab can also hold several players sitting at the same screen; they
// take turns, with the screen hidden in between.

import { Room, RoomError, normalizeRoomCode, type KeyValueStore } from "parlor";
import { parseHash, roomHash } from "./address";
import { findDeck } from "./decks";
import { meselo, type MeseloSettings } from "./rules";
import { preloadDeck } from "./ui/cards";
import { screenMode } from "./ui/game";
import { loadPastimes, stopPastime } from "./ui/pastime";
import { h } from "./ui/h";
import { homeView } from "./ui/home";
import { lockView } from "./ui/lock";
import { roomView } from "./ui/room";
import "./style.css";

/** A player who plays in this tab. */
export type Local = {
  /** Storage namespace of this player within the tab. */
  key: string;
  name: string;
  room: Room;
  /** Card numbers picked but not sent yet, and the clue being typed. */
  selected: number[];
  clue: string;
  lastPhase: string;
  /** Joined only because the address named them (address.ts). */
  fromAddress: boolean;
  off: () => void;
};

/** Everything the screens need besides the room state. */
export type App = {
  /** The players in this tab, and the one whose screen is shown. */
  locals: Local[];
  active: Local | null;
  /** The screen is hidden until someone says who plays now. */
  locked: boolean;
  /** The room of the active player. */
  readonly room: Room | null;
  /** The active player's picks and clue. */
  selected: number[];
  clue: string;
  /** Home page: the name and room code being typed. */
  name: string;
  code: string;
  /** What is being done, and the last error. */
  busy: string | null;
  error: string | null;
  zoom: { deck: string; card: number } | null;
  showMembers: boolean;
  /** The list of rounds is open; a past round is shown instead of the game. */
  showRounds: boolean;
  viewRound: number | null;
  toast: string | null;
  render(): void;
  setName(name: string): void;
  create(): void;
  join(code: string): void;
  /** The active player's name was taken: join again with another one. */
  retryName(name: string): void;
  /** Adds another player at this screen to the room. */
  addLocal(name: string): void;
  /** Shows the screen of a player in this tab. */
  switchTo(local: Local): void;
  lock(): void;
  /** A game action of the active player; hides the screen if others share it. */
  play(intent: unknown, hide?: boolean): void;
  /** The active player leaves the room. */
  leave(): void;
  notify(message: string): void;
};

// ---------------------------------------------------------------- tab storage

const TAB = "meselo:tab";
const LOCALS = "meselo:locals";
const LOCKED = "meselo:locked";

/** Storage of one player in this tab. */
const playerStorage = (key: string): KeyValueStore => ({
  getItem: (k) => sessionStorage.getItem(`meselo:${key}:${k}`),
  setItem: (k, v) => sessionStorage.setItem(`meselo:${key}:${k}`, v),
});

function saveLocals() {
  sessionStorage.setItem(LOCALS, JSON.stringify(app.locals.map((l) => ({ key: l.key, name: l.name }))));
  sessionStorage.setItem(LOCKED, app.locked ? "1" : "");
  // The address names the players too: see address.ts.
  const first = app.locals[0];
  if (first) history.replaceState(null, "", location.pathname + location.search + roomHash(first.room.code, app.locals.map((l) => l.name)));
}

function savedLocals(): { key: string; name: string }[] {
  try {
    const list = JSON.parse(sessionStorage.getItem(LOCALS) ?? "[]");
    return Array.isArray(list) ? list.filter((l) => typeof l?.key === "string" && typeof l?.name === "string") : [];
  } catch {
    return [];
  }
}

function newKey(): string {
  const used = new Set(app.locals.map((l) => l.key));
  let n = 1;
  while (used.has(`p${n}`)) n++;
  return `p${n}`;
}

/**
 * "Duplicate tab" copies sessionStorage, which would make two tabs the same
 * player. A tab asks the others whether its id is taken, and starts afresh
 * if it is.
 */
async function claimTab(): Promise<void> {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel("meselo-tabs");
  let id = sessionStorage.getItem(TAB);
  let taken = false;
  channel.onmessage = (e) => {
    const m = e.data as { who?: string; mine?: string };
    if (m.who && m.who === id) channel.postMessage({ mine: id });
    if (m.mine && m.mine === id) taken = true;
  };
  if (id) {
    channel.postMessage({ who: id });
    await new Promise((r) => setTimeout(r, 150));
  }
  if (!id || taken) {
    for (const k of Object.keys(sessionStorage)) if (k.startsWith("meselo:")) sessionStorage.removeItem(k);
    id = crypto.randomUUID();
    sessionStorage.setItem(TAB, id);
  }
}

// ---------------------------------------------------------------- the app

const root = document.querySelector<HTMLDivElement>("#app")!;
let toastTimer: ReturnType<typeof setTimeout> | undefined;

const app: App = {
  locals: [],
  active: null,
  locked: false,
  get room() {
    return app.active?.room ?? null;
  },
  get selected() {
    return app.active?.selected ?? [];
  },
  set selected(v) {
    if (app.active) app.active.selected = v;
  },
  get clue() {
    return app.active?.clue ?? "";
  },
  set clue(v) {
    if (app.active) app.active.clue = v;
  },
  // The last name typed on this browser is only a suggestion.
  name: localStorage.getItem("meselo:name") ?? "",
  code: location.hash.slice(1).split("/")[0] ?? "",
  busy: null,
  error: null,
  zoom: null,
  showMembers: false,
  showRounds: false,
  viewRound: null,
  toast: null,
  render,
  setName(name) {
    if (app.active) {
      app.active.name = name.trim() || app.active.name;
      saveLocals();
    } else app.name = name;
    localStorage.setItem("meselo:name", name.trim());
  },
  create() {
    void openFirst(undefined);
  },
  join(code) {
    void openFirst(code);
  },
  addLocal(name) {
    void addLocal(name);
  },
  retryName(name) {
    void retryName(name);
  },
  switchTo(local) {
    app.active = local;
    app.locked = false;
    app.zoom = null;
    app.showMembers = false;
    app.showRounds = false;
    app.viewRound = null;
    saveLocals();
    render();
  },
  lock() {
    app.locked = true;
    app.zoom = null;
    saveLocals();
    render();
  },
  play(intent, hide = true) {
    app.room?.play(intent);
    if (hide && app.locals.length > 1) app.lock();
  },
  leave() {
    const gone = app.active;
    if (!gone) return;
    gone.off();
    app.locals = app.locals.filter((l) => l !== gone);
    app.active = app.locals[0] ?? null;
    app.zoom = null;
    app.showMembers = false;
    app.showRounds = false;
    app.viewRound = null;
    if (app.locals.length === 0) {
      app.locked = false;
      history.replaceState(null, "", location.pathname + location.search);
    } else if (app.locals.length > 1) app.locked = true;
    saveLocals();
    render();
    void gone.room.leave();
  },
  notify(message) {
    app.toast = message;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      app.toast = null;
      render();
    }, 4_000);
    render();
  },
};

function checkName(name: string): boolean {
  if (name.trim()) return true;
  app.error = "Enter your name first.";
  render();
  return false;
}

/** Creates or joins a room from the home page, as the first player of the tab. */
async function openFirst(code: string | undefined) {
  if (!checkName(app.name)) return;
  if (code !== undefined && !normalizeRoomCode(code)) {
    app.error = "That is not a room code. It looks like m7k2-x9qd-4tbn.";
    render();
    return;
  }
  app.error = null;
  app.busy = code === undefined ? "Creating a room…" : "Connecting to the room…";
  render();
  try {
    leaveAll();
    const local = await openLocal(newKey(), app.name.trim(), code);
    app.active = local;
  } catch (e) {
    app.error = e instanceof RoomError ? e.message : `Something went wrong: ${(e as Error).message}`;
  } finally {
    app.busy = null;
    saveLocals();
    render();
  }
}

async function addLocal(name: string) {
  const room = app.room;
  if (!room || !name.trim()) return;
  if (app.locals.some((l) => l.name.toLowerCase() === name.trim().toLowerCase())) {
    app.notify(`${name.trim()} already plays at this screen.`);
    return;
  }
  app.busy = `Adding ${name.trim()}…`;
  render();
  try {
    await openLocal(newKey(), name.trim(), room.code);
  } catch (e) {
    app.notify(`Could not add ${name.trim()}: ${(e as Error).message}`);
  } finally {
    app.busy = null;
    saveLocals();
    render();
  }
}

async function retryName(name: string) {
  const old = app.active;
  if (!old || !name.trim()) return;
  const code = old.room.code;
  old.off();
  void old.room.leave();
  const at = app.locals.indexOf(old);
  app.locals = app.locals.filter((l) => l !== old);
  app.busy = "Connecting to the room…";
  render();
  try {
    const local = await openLocal(old.key, name.trim(), code);
    // Keep the player's place in the list of this screen.
    app.locals = app.locals.filter((l) => l !== local);
    app.locals.splice(at, 0, local);
    app.active = local;
    localStorage.setItem("meselo:name", name.trim());
  } catch (e) {
    app.active = app.locals[0] ?? null;
    app.notify(`Could not join: ${(e as Error).message}`);
  } finally {
    app.busy = null;
    saveLocals();
    render();
  }
}

/** The order of a round's steps, to tell a new step from a late copy of an old one. */
const STEPS = ["waiting", "clue", "submit", "vote", "reveal"];
let stepSeen = -1;

async function openLocal(key: string, name: string, code: string | undefined, fromAddress = false): Promise<Local> {
  const room = await Room.open({ game: meselo, name, code, storage: playerStorage(key) });
  const local: Local = { key, name, room, selected: [], clue: "", lastPhase: "", fromAddress, off: () => {} };
  const offState = room.subscribe(() => {
    // The card set is known: load its pictures before the game needs them.
    const deck = (room.state?.game as { deck?: string } | null)?.deck ?? (room.state?.settings as MeseloSettings | undefined)?.deck;
    if (deck && (room.status === "member" || room.status === "pending")) {
      preloadDeck(deck, findDeck(deck)?.cards ?? 0);
      void loadPastimes();
    }
    // A copied address names people who are already playing: this is
    // someone else, who joins under their own name.
    if (local.fromAddress && room.status === "name-taken") {
      dropTaken(local);
      return;
    }
    if (room.status === "member") local.fromAddress = false;
    // A new phase starts with nothing picked.
    const g = room.state?.game as { phase?: { name: string }; round?: number } | null;
    const phase = `${room.state?.phase}:${g?.round ?? ""}:${g?.phase?.name ?? ""}`;
    if (phase !== local.lastPhase) {
      local.lastPhase = phase;
      local.selected = [];
      // Players sharing the screen: each new step hides it, so that the next
      // one picks their name; the reveal is for everybody, so it opens it.
      // Every player of the tab has a connection of their own and sees the
      // same step a little apart: only the first sighting counts.
      const step = g?.phase ? (g.round ?? 0) * 10 + STEPS.indexOf(g.phase.name) : -1;
      if (step > stepSeen) {
        stepSeen = step;
        if (app.locals.length > 1 && g!.phase!.name !== "waiting") {
          app.locked = g!.phase!.name !== "reveal";
          if (app.locked) app.zoom = null;
          saveLocals();
        }
      }
    }
    render();
  });
  const offReject = room.onReject((r) =>
    app.notify(local === app.active || app.locals.length === 1 ? r.reason : `${local.name}: ${r.reason}`),
  );
  local.off = () => {
    offState();
    offReject();
  };
  app.locals.push(local);
  return local;
}

function dropTaken(local: Local) {
  local.off();
  void local.room.leave();
  app.locals = app.locals.filter((l) => l !== local);
  if (app.active === local) app.active = app.locals[0] ?? null;
  if (app.locals.length === 0) {
    sessionStorage.removeItem(LOCALS);
    history.replaceState(null, "", location.pathname + location.search + roomHash(local.room.code, []));
    app.name = "";
    app.locked = false;
  } else saveLocals();
  render();
}

function leaveAll() {
  for (const l of app.locals) {
    l.off();
    void l.room.leave();
  }
  app.locals = [];
  app.active = null;
  app.locked = false;
}

/** Rebuilds the page, keeping the focus and caret of the input being typed in. */
function render() {
  const active = document.activeElement as HTMLInputElement | null;
  const key = active?.getAttribute?.("data-key");
  const caret = key ? [active!.selectionStart, active!.selectionEnd] : null;

  const room = app.room;
  // The tab title says whose screen it is, for switching between tabs.
  document.title = app.active ? `${app.active.name} · Mesélő` : "Mesélő";
  // The page's colour says what this player is doing: waiting, telling,
  // giving cards or voting.
  const mode = room && !app.locked ? screenMode(room) : null;
  document.body.dataset.mode = mode ?? "";
  if (mode !== "wait" || app.viewRound !== null) stopPastime();
  root.replaceChildren(!room ? homeView(app) : app.locked ? lockView(app) : roomView(app, room));
  if (app.toast) root.append(h("div", { class: "toast", role: "status" }, app.toast));

  if (key) {
    const again = root.querySelector<HTMLInputElement>(`[data-key="${key}"]`);
    if (again) {
      again.focus();
      if (caret && caret[0] != null && caret[1] != null) again.setSelectionRange(caret[0], caret[1]);
    }
  }
}

// ---------------------------------------------------------------- page life

/**
 * Opens again the players this tab had, after a reload or a return from the
 * back/forward cache; or the players the address names (see address.ts).
 */
async function restore(code: string, names: readonly string[] = []) {
  let saved = savedLocals();
  const locked = sessionStorage.getItem(LOCKED) === "1";
  const fromAddress = saved.length === 0;
  if (fromAddress) saved = names.map((name, i) => ({ key: `p${i + 1}`, name }));
  if (saved.length === 0) {
    // A link opened in a new tab: this may well be someone else than the
    // last name typed here, so they type their name and press Join.
    app.code = code;
    app.name = "";
    render();
    root.querySelector<HTMLInputElement>('[data-key="name"]')?.focus();
    return;
  }
  app.busy = "Connecting to the room…";
  render();
  leaveAll();
  for (const s of saved) {
    try {
      await openLocal(s.key, s.name, code, fromAddress);
    } catch (e) {
      app.error = e instanceof RoomError ? e.message : `Something went wrong: ${(e as Error).message}`;
      break;
    }
  }
  app.active = app.locals[0] ?? null;
  app.locked = locked && app.locals.length > 0;
  app.busy = null;
  saveLocals();
  render();
}

// Leaving the page tells the others at once; the relay's Last Will would
// otherwise take up to ~20 s.
addEventListener("pagehide", () => {
  for (const l of app.locals) void l.room.leave();
});

// Back from the browser's back/forward cache: the page left the room on the
// way out, so join again (the players are recognised by their ids).
addEventListener("pageshow", (e) => {
  const room = app.locals[0]?.room;
  if (e.persisted && room?.status === "left") void restore(room.code);
});

addEventListener("hashchange", () => {
  const { code, names } = parseHash(location.hash);
  const current = app.room && normalizeRoomCode(app.room.code);
  if (!code || code === current) return;
  // Another room: this tab's players join it only if the address names them.
  leaveAll();
  sessionStorage.removeItem(LOCALS);
  void restore(code, names);
});

await claimTab();
const initial = parseHash(location.hash);
if (initial.code) void restore(initial.code, initial.names);
else {
  sessionStorage.removeItem(LOCALS);
  render();
}
