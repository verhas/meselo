// The game screen: scoreboard, the current phase, your hand.
// Rules: games/meselo/docs/state-machine.md.

import type { PlayerId, Room } from "parlor";
import type { App } from "../main";
import { MAX_CLUE_LENGTH, waitingFor, type MeseloState, type Phase } from "../rules";
import { cardGrid, cardView } from "./cards";
import { cls, h, type Child } from "./h";
import { codeBox, hideButton, membersPanel } from "./room";

type Ctx = {
  app: App;
  room: Room;
  g: MeseloState;
  me: PlayerId;
  name: (p: PlayerId) => string;
  online: (p: PlayerId) => boolean;
};

export function gameView(app: App, room: Room): HTMLElement {
  const s = room.state!;
  const g = s.game as MeseloState;
  const c: Ctx = {
    app,
    room,
    g,
    me: room.self,
    name: (p) => (p === room.self ? "you" : (s.members.find((m) => m.id === p)?.name ?? "someone who left")),
    online: (p) => s.members.find((m) => m.id === p)?.online ?? false,
  };
  const toggleMembers = () => {
    app.showMembers = !app.showMembers;
    app.render();
  };
  return h(
    "main",
    { class: "game" },
    h(
      "header",
      { class: "top" },
      h("h1", null, "Mesélő"),
      g.round > 0 && h("span", { class: "round" }, `Round ${g.round}`),
      h(
        "button",
        { class: cls("quiet", s.pending.length > 0 && room.isHost && "attention"), onclick: toggleMembers },
        app.showMembers ? "Hide people" : `People${s.pending.length > 0 && room.isHost ? ` (${s.pending.length} waiting)` : ""}`,
      ),
      hideButton(app),
      h("button", { class: "quiet", onclick: () => app.leave() }, "Leave"),
    ),
    room.isHost &&
      !app.showMembers &&
      s.pending.length > 0 &&
      h(
        "div",
        { class: "banner" },
        `${s.pending.map((p) => p.name).join(", ")} ${s.pending.length === 1 ? "wants" : "want"} to join. `,
        h("button", { class: "primary", onclick: toggleMembers }, "Show"),
      ),
    app.showMembers && h("div", { class: "drawer" }, codeBox(app, room, true), membersPanel(app, room)),
    scoreboard(c),
    phaseView(c),
    waitingView(c),
    handView(c),
  );
}

// ---------------------------------------------------------------- scoreboard

function scoreboard(c: Ctx): HTMLElement {
  const { g } = c;
  const ph = g.phase;
  const inRound = "players" in ph ? ph.players : [];
  const acted = (p: PlayerId) =>
    (ph.name === "submit" && p in ph.submitted) || (ph.name === "vote" && p in ph.votes);
  return h(
    "ol",
    { class: "scores" },
    g.seats.map((p) =>
      h(
        "li",
        { class: cls(p === c.me && "me", !c.online(p) && "offline", ph.name !== "waiting" && !inRound.includes(p) && "out") },
        h("span", { class: "name" }, p === c.me ? "You" : c.name(p)),
        h("span", { class: "score" }, String(g.scores[p] ?? 0)),
        ph.name !== "waiting" && p === g.storyteller && h("span", { class: "tag teller" }, "storyteller"),
        acted(p) && h("span", { class: "tag done" }, "✓"),
        g.observers.includes(p) && h("span", { class: "tag" }, "observer"),
        !c.online(p) && h("span", { class: "tag" }, "offline"),
      ),
    ),
  );
}

// ---------------------------------------------------------------- phases

function clueLine(clue: string | null): HTMLElement {
  return clue
    ? h("p", { class: "clue" }, "“", clue, "”")
    : h("p", { class: "clue none" }, "The clue was said on the call.");
}

function phaseView(c: Ctx): HTMLElement {
  const { g, me, room, app } = c;
  const ph = g.phase;
  const teller = g.storyteller;
  const iTell = teller === me;
  const inRound = "players" in ph && ph.players.includes(me);
  const later = !inRound && ph.name !== "waiting" && ph.name !== "reveal" && h("p", { class: "hint" }, "You play from the next round.");

  switch (ph.name) {
    case "waiting":
      return panel(
        "Waiting for players",
        h("p", null, "A round needs 3 players online. It starts by itself as soon as there are."),
      );

    case "clue":
      if (iTell) {
        const tell = () => {
          app.play({ type: "tell", card: app.selected[0], clue: app.clue });
          app.clue = "";
        };
        return panel(
          "You are the storyteller",
          h("p", null, "Pick a card from your hand below and say something about it on the call: a word, a sentence, a sound, a line of a song. Not too obvious, not too obscure."),
          h(
            "div",
            { class: "row" },
            h("input", {
              "data-key": "clue",
              value: app.clue,
              maxLength: MAX_CLUE_LENGTH,
              placeholder: "Type the clue too (optional)",
              oninput: (e: Event) => (app.clue = (e.target as HTMLInputElement).value),
            }),
            h("button", { class: "primary", disabled: app.selected.length !== 1, onclick: tell }, "Tell"),
          ),
        );
      }
      return panel(
        teller ? `${cap(c.name(teller))} is the storyteller` : "A new round",
        h("p", null, "They are choosing a card and will say a clue on the call."),
        later,
      );

    case "submit": {
      const given = ph.submitted[me];
      const n = ph.perPlayer;
      if (inRound && !iTell) {
        const give = () => app.play({ type: "submit", cards: app.selected });
        return panel(
          n === 1 ? "Give a card that fits the clue" : "Give two cards that fit the clue",
          clueLine(ph.clue),
          h(
            "p",
            null,
            given
              ? "You gave yours; you can still change until everyone has given."
              : `Pick ${n === 1 ? "a card" : "two cards"} from your hand below. The others will look for the storyteller's card among them.`,
          ),
          h("button", { class: "primary", disabled: app.selected.length !== n, onclick: give }, given ? "Change" : "Give"),
        );
      }
      return panel(
        iTell ? "The others are choosing cards for your clue" : "Players are choosing cards",
        clueLine(ph.clue),
        later,
      );
    }

    case "vote": {
      const voter = inRound && !iTell;
      const mine = ph.votes[me];
      const table = cardGrid(
        ph.table.map((t, i) => {
          const own = t.owner === me;
          return cardView(app, g.deck, t.card, {
            label: String(i + 1),
            selected: voter && (app.selected[0] === i || (app.selected.length === 0 && mine === i)),
            disabled: own,
            onpick: voter && !own ? () => pick(app, i, 1) : undefined,
            caption: own ? "your card" : mine === i ? "your vote" : null,
          });
        }),
        "table",
      );
      if (voter) {
        const slot = app.selected[0];
        return panel(
          "Which one is the storyteller's card?",
          clueLine(ph.clue),
          table,
          h(
            "button",
            { class: "primary", disabled: slot === undefined || slot === mine, onclick: () => app.play({ type: "vote", slot }) },
            slot === undefined ? "Pick a card" : mine === undefined ? `Vote for card ${slot + 1}` : `Change vote to card ${slot + 1}`,
          ),
        );
      }
      return panel(iTell ? "The others are looking for your card" : "Players are voting", clueLine(ph.clue), table, later);
    }

    case "reveal":
      return revealView(c, ph);
  }
}

function revealView(c: Ctx, ph: Extract<Phase, { name: "reveal" }>): HTMLElement {
  const { g, app, room } = c;
  const teller = g.storyteller!;
  const voters = ph.players.filter((p) => p !== teller);
  const found = voters.filter((p) => ph.table[ph.votes[p]!]?.owner === teller).length;
  const verdict =
    voters.length === 0
      ? "Nobody voted."
      : found === 0
        ? "Nobody found the storyteller's card: too hard. The storyteller gets nothing."
        : found === voters.length
          ? "Everybody found it: too easy. The storyteller gets nothing."
          : `${found} of ${voters.length} found the storyteller's card.`;
  const table = cardGrid(
    ph.table.map((t, i) => {
      const by = voters.filter((p) => ph.votes[p] === i).map(c.name);
      return cardView(app, g.deck, t.card, {
        label: String(i + 1),
        marked: t.owner === teller,
        caption: [
          h("strong", null, t.owner === teller ? `${cap(c.name(t.owner))} (storyteller)` : cap(c.name(t.owner))),
          by.length > 0 && h("span", { class: "votes" }, `votes: ${by.join(", ")}`),
        ],
      });
    }),
    "table",
  );
  const gains = Object.entries(ph.gained)
    .filter(([p]) => g.seats.includes(p))
    .sort((a, b) => b[1] - a[1]);
  return panel(
    "The cards",
    clueLine(ph.clue),
    h("p", null, verdict),
    table,
    h(
      "ul",
      { class: "gains" },
      gains.map(([p, n]) => h("li", null, h("span", null, cap(c.name(p))), h("strong", null, `+${n}`), h("span", { class: "hint" }, ` = ${g.scores[p] ?? 0}`))),
    ),
    g.seats.includes(c.me) && h("button", { class: "primary big", onclick: () => room.play({ type: "next" }) }, "Next round"),
  );
}

/** Who the phase waits for, with "Continue without" where the rules allow it. */
function waitingView(c: Ctx): HTMLElement | null {
  const { g, me, room } = c;
  const waiting = waitingFor(g);
  if (waiting.length === 0 || !("players" in g.phase)) return null;
  const inRound = g.phase.players.includes(me);
  const mayAlways = me === g.storyteller || room.isHost;
  return h(
    "section",
    { class: "waiting" },
    h("span", null, "Waiting for "),
    waiting.map((p, i) => {
      const offline = !c.online(p);
      const may = p !== me && (mayAlways || (inRound && offline));
      return h(
        "span",
        { class: "who" },
        i > 0 && ", ",
        c.name(p),
        offline && " (offline)",
        may && h("button", { class: "quiet small", onclick: () => room.play({ type: "skip", player: p }) }, `Continue without ${c.name(p)}`),
      );
    }),
  );
}

function handView(c: Ctx): HTMLElement | null {
  const { g, me, app } = c;
  const hand = g.hands[me];
  if (!hand || hand.length === 0) return null;
  const ph = g.phase;
  const inRound = "players" in ph && ph.players.includes(me);
  const limit =
    ph.name === "clue" && g.storyteller === me ? 1 : ph.name === "submit" && inRound && g.storyteller !== me ? ph.perPlayer : 0;
  const given = ph.name === "submit" ? (ph.submitted[me] ?? []) : [];
  return h(
    "section",
    { class: "hand" },
    h("h2", null, "Your hand"),
    cardGrid(
      hand.map((card) =>
        cardView(app, g.deck, card, {
          selected: app.selected.includes(card),
          onpick: limit > 0 ? () => pick(app, card, limit) : undefined,
          caption: given.includes(card) ? "given" : null,
        }),
      ),
    ),
  );
}

// ---------------------------------------------------------------- helpers

/** Toggles `item` in the selection, keeping at most `limit` (the newest). */
function pick(app: App, item: number, limit: number) {
  if (app.selected.includes(item)) app.selected = app.selected.filter((x) => x !== item);
  else app.selected = [...app.selected, item].slice(-limit);
  app.render();
}

function panel(title: string, ...body: Child[]): HTMLElement {
  return h("section", { class: "phase" }, h("h2", null, title), ...body);
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
