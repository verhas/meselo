// The app: home page, joining, lobby and game, driven by one Room.

import { Room, RoomError, normalizeRoomCode, type KeyValueStore } from "parlor";
import { meselo } from "./rules";
import { h } from "./ui/h";
import { homeView } from "./ui/home";
import { roomView } from "./ui/room";
import "./style.css";

/** Everything the screens need besides the room state. */
export type App = {
  room: Room | null;
  name: string;
  /** Home page: the room code being typed. */
  code: string;
  /** Home page: what is being done, and the last error. */
  busy: string | null;
  error: string | null;
  /** Card numbers picked but not sent yet. */
  selected: number[];
  clue: string;
  zoom: { deck: string; card: number } | null;
  showMembers: boolean;
  toast: string | null;
  storage: KeyValueStore;
  render(): void;
  setName(name: string): void;
  create(): void;
  join(code: string): void;
  leave(): void;
  notify(message: string): void;
};

// "?as=2" gives a tab its own player id and name, to play several seats in
// one browser while testing.
const ns = new URLSearchParams(location.search).get("as");
const storage: KeyValueStore = ns
  ? { getItem: (k) => localStorage.getItem(`as-${ns}:${k}`), setItem: (k, v) => localStorage.setItem(`as-${ns}:${k}`, v) }
  : localStorage;

const root = document.querySelector<HTMLDivElement>("#app")!;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let unsubscribe: (() => void) | null = null;

const app: App = {
  room: null,
  name: storage.getItem("meselo:name") ?? "",
  code: location.hash.slice(1),
  busy: null,
  error: null,
  selected: [],
  clue: "",
  zoom: null,
  showMembers: false,
  toast: null,
  storage,
  render,
  setName(name) {
    app.name = name;
    storage.setItem("meselo:name", name.trim());
  },
  create() {
    void open(undefined);
  },
  join(code) {
    void open(code);
  },
  leave() {
    const room = app.room;
    detach();
    history.replaceState(null, "", location.pathname + location.search);
    render();
    void room?.leave();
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

async function open(code: string | undefined) {
  const name = app.name.trim();
  if (!name) {
    app.error = "Enter your name first.";
    render();
    return;
  }
  if (code !== undefined && !normalizeRoomCode(code)) {
    app.error = "That is not a room code. It looks like m7k2-x9qd-4tbn.";
    render();
    return;
  }
  app.error = null;
  app.busy = code === undefined ? "Creating a room…" : "Connecting to the room…";
  render();
  try {
    const room = await Room.open({ game: meselo, name, code, storage });
    attach(room);
    history.replaceState(null, "", `${location.pathname}${location.search}#${room.code}`);
  } catch (e) {
    app.error = e instanceof RoomError ? e.message : `Something went wrong: ${(e as Error).message}`;
  } finally {
    app.busy = null;
    render();
  }
}

let lastPhase = "";

function attach(room: Room) {
  detach();
  app.room = room;
  const offState = room.subscribe(() => {
    // A new phase starts with nothing picked.
    const g = room.state?.game as { phase?: { name: string }; round?: number } | null;
    const phase = `${room.state?.phase}:${g?.round ?? ""}:${g?.phase?.name ?? ""}`;
    if (phase !== lastPhase) {
      lastPhase = phase;
      app.selected = [];
    }
    render();
  });
  const offReject = room.onReject((r) => app.notify(r.reason));
  unsubscribe = () => {
    offState();
    offReject();
  };
}

function detach() {
  unsubscribe?.();
  unsubscribe = null;
  app.room = null;
  app.selected = [];
  app.clue = "";
  app.zoom = null;
  app.showMembers = false;
}

/** Rebuilds the page, keeping the focus and caret of the input being typed in. */
function render() {
  const active = document.activeElement as HTMLInputElement | null;
  const key = active?.getAttribute?.("data-key");
  const caret = key ? [active!.selectionStart, active!.selectionEnd] : null;

  root.replaceChildren(app.room ? roomView(app, app.room) : homeView(app));
  if (app.toast) root.append(h("div", { class: "toast", role: "status" }, app.toast));

  if (key) {
    const again = root.querySelector<HTMLInputElement>(`[data-key="${key}"]`);
    if (again) {
      again.focus();
      if (caret && caret[0] != null && caret[1] != null) again.setSelectionRange(caret[0], caret[1]);
    }
  }
}

// Leaving the page tells the others at once; the relay's Last Will would
// otherwise take up to ~20 s.
addEventListener("pagehide", () => void app.room?.leave());

addEventListener("hashchange", () => {
  const code = normalizeRoomCode(location.hash);
  const current = app.room && normalizeRoomCode(app.room.code);
  if (code && code !== current) app.join(location.hash);
});

const initial = location.hash.length > 1 ? location.hash : null;
if (initial && app.name.trim()) app.join(initial);
else {
  if (initial) app.error = "Enter your name to join the room.";
  render();
}
