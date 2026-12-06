// The general page: your name, then create a room or join one by its code.
// Opened with a room link, it only asks for the name.

import { MAX_NAME_LENGTH } from "parlor";
import { parseHash } from "../address";
import type { App } from "../main";
import { decks, licenseUrl } from "../decks";
import { h } from "./h";

export function homeView(app: App): HTMLElement {
  // Opened with a room link: the only thing to do is to join that room.
  if (parseHash(location.hash).code) return inviteView(app);
  const busy = app.busy !== null;
  const join = (e: Event) => {
    e.preventDefault();
    app.join(app.code);
  };
  return h(
    "main",
    { class: "home" },
    h("h1", null, "Mesélő"),
    h("p", { class: "tagline" }, "A storytelling game for friends on a call."),

    nameField(app, busy),
    h(
      "section",
      { class: "choice" },
      h("h2", null, "Start a new room"),
      h("p", { class: "hint" }, "You will be the host and get a room code to send to the others."),
      h("button", { class: "primary", disabled: busy, onclick: () => app.create() }, "Create a room"),
    ),

    h(
      "form",
      { class: "choice", onsubmit: join },
      h("h2", null, "Join a room"),
      h("p", { class: "hint" }, "Type or paste the room code the host gave you."),
      h(
        "div",
        { class: "row" },
        h("input", {
          "data-key": "code",
          class: "code-input",
          value: app.code,
          placeholder: "m7k2-x9qd-4tbn",
          autocomplete: "off",
          autocapitalize: "off",
          spellcheck: false,
          disabled: busy,
          oninput: (e: Event) => (app.code = (e.target as HTMLInputElement).value),
        }),
        h("button", { type: "submit", disabled: busy }, "Join"),
      ),
    ),

    app.busy && h("p", { class: "busy" }, app.busy),
    app.error && h("p", { class: "error", role: "alert" }, app.error),

    footer(),
  );
}

function inviteView(app: App): HTMLElement {
  const busy = app.busy !== null;
  const join = (e: Event) => {
    e.preventDefault();
    const code = parseHash(location.hash).code;
    if (code) app.join(code);
  };
  return h(
    "main",
    { class: "home invite" },
    h("h1", null, "Mesélő"),
    h("p", { class: "tagline" }, "You are invited to a game of storytelling."),
    h(
      "form",
      { onsubmit: join },
      nameField(app, busy),
      h("button", { class: "primary big", type: "submit", disabled: busy }, "Join the game"),
    ),
    app.busy && h("p", { class: "busy" }, app.busy),
    app.error && h("p", { class: "error", role: "alert" }, app.error),
    footer(),
  );
}

function nameField(app: App, busy: boolean): HTMLElement {
  return h(
    "label",
    { class: "field" },
    h("span", null, "Your name"),
    h("input", {
      "data-key": "name",
      value: app.name,
      maxLength: MAX_NAME_LENGTH,
      autocomplete: "nickname",
      placeholder: "e.g. Anna",
      disabled: busy,
      oninput: (e: Event) => app.setName((e.target as HTMLInputElement).value),
    }),
  );
}

function footer(): HTMLElement {
  return h(
    "footer",
    null,
    "Card sets: ",
    decks.map((d, i) => [i > 0 && ", ", h("a", { href: licenseUrl(d.id), target: "_blank" }, d.name)]),
    ". ",
    h("a", { href: "https://github.com/verhas/meselo", target: "_blank" }, "Source"),
  );
}
