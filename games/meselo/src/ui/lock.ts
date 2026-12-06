// The hidden screen: shown between two players who share the screen, so
// nobody sees the other's cards by accident. It shows who the game waits
// for, and nothing about the cards.

import { MAX_NAME_LENGTH } from "parlor";
import type { App, Local } from "../main";
import { waitingFor, type MeseloState } from "../rules";
import { h } from "./h";

export function lockView(app: App): HTMLElement {
  return h(
    "main",
    { class: "lock" },
    h("h1", null, "Mesélő"),
    h("p", { class: "lock-title" }, "The screen is hidden."),
    h("h2", null, app.locals.length > 1 ? "Who plays now?" : "Show the screen to"),
    h(
      "div",
      { class: "who-list" },
      app.locals.map((l) =>
        h("button", { class: "who-button", onclick: () => app.switchTo(l) }, h("strong", null, l.name), h("span", { class: "hint" }, state(l))),
      ),
    ),
    addLocalForm(app),
    h(
      "p",
      { class: "hint" },
      "A friend with their own device? They open the page there and type the room code. Need a plain screen to switch to? ",
      blankLink("Open a blank page"),
      ".",
    ),
  );
}

/** What the game expects of a player, without telling anything secret. */
function state(l: Local): string {
  const r = l.room;
  switch (r.status) {
    case "joining":
      return "connecting…";
    case "pending":
      return "waiting for the host to let them in";
    case "denied":
    case "removed":
      return "not in the room";
    case "left":
      return "left";
    case "incompatible":
      return "needs a reload";
    case "name-taken":
      return "the name is taken: choose another";
  }
  const s = r.state;
  if (!s || s.phase === "lobby") return "in the lobby";
  const g = s.game as MeseloState;
  if (!g.seats.includes(r.self)) return "watching";
  if (waitingFor(g).includes(r.self)) return "your turn";
  if (g.phase.name === "reveal") return "the cards are shown";
  return "nothing to do now";
}

/**
 * A link to the blank page. The page opens in a tab named "meselo-blank": the
 * first click opens it, later clicks bring the same tab to the front instead
 * of opening another one. (The browser decides in the end; all common ones
 * switch to a named tab that this tab opened.)
 */
export function blankLink(text: string): HTMLElement {
  const open = (e: Event) => {
    e.preventDefault();
    const url = new URL("blank.html", location.href).href;
    const tab = window.open("", "meselo-blank");
    if (!tab) {
      window.open(url, "_blank"); // popups blocked: at least open one
      return;
    }
    try {
      if (tab.location.href === "about:blank") tab.location.replace(url);
    } catch {
      tab.location.replace(url);
    }
    tab.focus();
  };
  return h("a", { href: "blank.html", target: "meselo-blank", onclick: open }, text);
}

/** The name being typed survives re-renders here. */
let typed = "";

/** Another player who sits at this screen joins the room from this tab. */
export function addLocalForm(app: App): HTMLElement {
  return h(
    "form",
    {
      class: "add-local",
      onsubmit: (e: Event) => {
        e.preventDefault();
        if (!typed.trim()) return;
        const name = typed;
        typed = "";
        app.addLocal(name);
      },
    },
    h("label", { for: "add-local-name" }, "Another player at this screen"),
    h(
      "div",
      { class: "row" },
      h("input", {
        id: "add-local-name",
        "data-key": "add-local",
        value: typed,
        maxLength: MAX_NAME_LENGTH,
        placeholder: "Their name",
        autocomplete: "off",
        disabled: app.busy !== null,
        oninput: (e: Event) => (typed = (e.target as HTMLInputElement).value),
      }),
      h("button", { type: "submit", disabled: app.busy !== null }, "Add"),
    ),
  );
}
