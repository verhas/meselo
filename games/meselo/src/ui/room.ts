// Inside a room: the joining states, the lobby, member management, and the
// game screen when the game runs.

import { MAX_NAME_LENGTH, type Member, type Room } from "parlor";
import type { App } from "../main";
import { decks, findDeck } from "../decks";
import { meselo, type MeseloSettings } from "../rules";
import { cardImage } from "./cards";
import { gameView } from "./game";
import { addLocalForm, blankLink } from "./lock";
import { cls, h } from "./h";

export function roomView(app: App, room: Room): HTMLElement {
  const view = roomContent(app, room);
  return app.locals.length > 1 ? h("div", null, localBar(app), view) : view;
}

/** The players who share this screen: whose screen it is, and switching. */
function localBar(app: App): HTMLElement {
  return h(
    "nav",
    { class: "local-bar", "aria-label": "Players at this screen" },
    h("span", { class: "hint" }, "At this screen:"),
    app.locals.map((l) =>
      l === app.active
        ? h("span", { class: "tag teller" }, l.name)
        : h("button", { class: "quiet small", onclick: () => app.switchTo(l) }, l.name),
    ),
    h("button", { class: "small", onclick: () => app.lock() }, "Hide screen"),
  );
}

/** The name of the player whose screen this is, always in sight. */
export function whoAmI(app: App, room: Room): HTMLElement {
  const name = room.state?.members.find((m) => m.id === room.self)?.name ?? app.active?.name ?? "";
  return h("span", { class: "me-badge" }, "You are ", h("strong", null, name));
}

/** Hides the screen before passing the device to someone else. */
export function hideButton(app: App): HTMLElement | null {
  return app.locals.length > 1 ? null : h("button", { class: "quiet", onclick: () => app.lock() }, "Hide screen");
}

function roomContent(app: App, room: Room): HTMLElement {
  const s = room.state;
  const back = h("button", { onclick: () => app.leave() }, "Back to the start");
  switch (room.status) {
    case "joining":
      return notice("Connecting to the room…", "If nothing happens, check the room code.", back);
    case "pending":
      return notice("Waiting for the host to let you in…", `The host sees your name, ${app.name}.`, back);
    case "denied":
      return notice("The host did not let you in.", null, back);
    case "removed":
      return notice("The host removed you from the room.", null, back);
    case "incompatible":
      return notice(
        "This room plays another version of Mesélő.",
        "Reload the page to get the latest version.",
        h("button", { class: "primary", onclick: () => location.reload() }, "Reload"),
      );
    case "left":
      return notice("You left the room.", null, back);
    case "name-taken":
      return nameTakenView(app, back);
  }
  if (!s) return notice("Connecting…", null, back);
  return h(
    "div",
    { class: "room" },
    !room.connected && h("div", { class: "banner warn" }, "Connection lost, reconnecting…"),
    s.phase === "lobby" ? lobbyView(app, room) : gameView(app, room),
    app.zoom && zoomView(app),
  );
}

let newName = "";

/** Someone in the room already has this name: pick another and join again. */
function nameTakenView(app: App, back: HTMLElement): HTMLElement {
  const name = app.active?.name ?? "";
  const join = (e: Event) => {
    e.preventDefault();
    if (newName.trim()) app.retryName(newName);
    newName = "";
  };
  return h(
    "main",
    { class: "notice" },
    h("h1", null, "Mesélő"),
    h("h2", null, `Someone in this room is already called ${name}.`),
    h("p", null, "Names are unique in a room. Choose another one, for example with an initial."),
    h(
      "form",
      { class: "row", onsubmit: join },
      h("input", {
        "data-key": "new-name",
        value: newName,
        maxLength: MAX_NAME_LENGTH,
        placeholder: `${name} B.`,
        disabled: app.busy !== null,
        oninput: (e: Event) => (newName = (e.target as HTMLInputElement).value),
      }),
      h("button", { class: "primary", type: "submit", disabled: app.busy !== null }, "Join"),
    ),
    h("p", null, back),
  );
}

function notice(title: string, text: string | null, action: HTMLElement): HTMLElement {
  return h("main", { class: "notice" }, h("h1", null, "Mesélő"), h("h2", null, title), text && h("p", null, text), action);
}

// ---------------------------------------------------------------- lobby

function lobbyView(app: App, room: Room): HTMLElement {
  const s = room.state!;
  const settings = s.settings as MeseloSettings;
  const ready = s.members.filter((m) => m.seated && m.online).length;
  const enough = ready >= meselo.minPlayers;
  return h(
    "main",
    { class: "lobby" },
    h("header", { class: "top" }, h("h1", null, "Mesélő"), whoAmI(app, room), hideButton(app), h("button", { class: "quiet", onclick: () => app.leave() }, "Leave")),
    codeBox(app, room, room.isHost),
    membersPanel(app, room),
    h(
      "section",
      { class: "panel" },
      h("h2", null, "Card set"),
      room.isHost
        ? h(
            "select",
            {
              onchange: (e: Event) =>
                room.session({ type: "configure", settings: { deck: (e.target as HTMLSelectElement).value } }),
            },
            decks.map((d) => h("option", { value: d.id, selected: d.id === settings.deck }, `${d.name} (${d.cards} cards)`)),
          )
        : h("p", null, findDeck(settings.deck)?.name ?? settings.deck, h("span", { class: "hint" }, " (the host chooses)")),
    ),
    h(
      "section",
      { class: "start" },
      room.isHost &&
        h("button", { class: "primary big", disabled: !enough, onclick: () => room.session({ type: "start" }) }, "Start the game"),
      h(
        "p",
        { class: "hint" },
        !enough
          ? `A game needs at least ${meselo.minPlayers} players online; ${ready} so far.`
          : room.isHost
            ? `${ready} players. Start when everybody is here; people can still join during the game.`
            : `${ready} players. The host starts the game when everybody is here.`,
      ),
    ),
  );
}

export function codeBox(app: App, room: Room, explain: boolean): HTMLElement {
  const link = `${location.origin}${location.pathname}#${room.code}`;
  const copy = (text: string, what: string) =>
    navigator.clipboard.writeText(text).then(
      () => app.notify(`${what} copied`),
      () => app.notify(`Copying failed; select the ${what.toLowerCase()} by hand`),
    );
  return h(
    "section",
    { class: "panel code-box" },
    h("h2", null, "Room code"),
    h("p", { class: "code" }, room.code),
    h(
      "div",
      { class: "row" },
      h("button", { onclick: () => copy(room.code, "Room code") }, "Copy code"),
      h("button", { class: "quiet", onclick: () => copy(link, "Link") }, "Copy link"),
    ),
    explain &&
      h("p", { class: "hint" }, "Send the code to the others by chat or read it out on the call. They open this page and type it in."),
  );
}

// ---------------------------------------------------------------- members

/** Who is here; the host lets people in, makes observers and removes. */
export function membersPanel(app: App, room: Room): HTMLElement {
  const s = room.state!;
  const host = room.isHost;
  const offline = s.members.filter((m) => !m.online);
  return h(
    "section",
    { class: "panel members" },
    h("h2", null, "People"),
    s.pending.length > 0 &&
      h(
        "ul",
        { class: "pending" },
        s.pending.map((p) =>
          h(
            "li",
            null,
            h("span", { class: "name" }, p.name),
            host
              ? h(
                  "span",
                  { class: "actions" },
                  h("button", { class: "primary", onclick: () => room.session({ type: "admit", player: p.id }) }, "Let in"),
                  offline.length > 0 &&
                    h(
                      "select",
                      {
                        "aria-label": "Let in as a returning player",
                        onchange: (e: Event) => {
                          const as = (e.target as HTMLSelectElement).value;
                          if (as) room.session({ type: "admit", player: p.id, as });
                        },
                      },
                      h("option", { value: "" }, "Let in as…"),
                      offline.map((m) => h("option", { value: m.id }, `${m.name} (returning)`)),
                    ),
                  h("button", { class: "quiet", onclick: () => room.session({ type: "deny", player: p.id }) }, "Deny"),
                )
              : h("span", { class: "hint" }, " wants to join; the host lets them in"),
          ),
        ),
      ),
    h(
      "ul",
      null,
      s.members.map((m) => memberRow(app, room, m)),
    ),
    addLocalForm(app),
    h(
      "p",
      { class: "hint" },
      "Players at the same screen take turns; hide the screen when you pass it on. Or switch to a ",
      blankLink("blank page"),
      ".",
    ),
  );
}

function memberRow(app: App, room: Room, m: Member): HTMLElement {
  const s = room.state!;
  const me = m.id === room.self;
  const here = !me && app.locals.some((l) => l.room.self === m.id);
  return h(
    "li",
    { class: cls(!m.online && "offline") },
    h("span", { class: cls("dot", m.online && "on"), title: m.online ? "online" : "offline" }),
    me
      ? h("input", {
          "data-key": "rename",
          class: "rename",
          value: m.name,
          maxLength: 24,
          "aria-label": "Your name",
          onchange: (e: Event) => {
            const name = (e.target as HTMLInputElement).value;
            const same = (n: string) => n.trim().toLocaleLowerCase() === name.trim().toLocaleLowerCase();
            if (!name.trim() || [...s.members, ...s.pending].some((p) => p.id !== m.id && same(p.name))) {
              app.notify(name.trim() ? `Someone here is already called ${name.trim()}` : "A name cannot be empty");
              app.render();
              return;
            }
            app.setName(name);
            room.session({ type: "rename", name });
          },
        })
      : h("span", { class: "name" }, m.name),
    me && h("span", { class: "tag teller" }, "you"),
    m.id === s.host && h("span", { class: "tag" }, "host"),
    !m.seated && h("span", { class: "tag" }, "observer"),
    !m.online && h("span", { class: "tag" }, "offline"),
    here && h("span", { class: "tag" }, "this screen"),
    room.isHost &&
      h(
        "span",
        { class: "actions" },
        h(
          "button",
          { class: "quiet", onclick: () => room.session({ type: "seat", player: m.id, seated: !m.seated }) },
          m.seated ? "Make observer" : "Make player",
        ),
        !me && h("button", { class: "quiet", onclick: () => room.session({ type: "remove", player: m.id }) }, "Remove"),
      ),
  );
}

// ---------------------------------------------------------------- zoom


function zoomView(app: App): HTMLElement {
  const z = app.zoom!;
  const close = () => {
    app.zoom = null;
    app.render();
  };
  return h("div", { class: "zoom", role: "dialog", onclick: close }, cardImage(z.deck, z.card, true));
}
