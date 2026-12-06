import { describe, expect, it } from "vitest";
import type { GameContext, PlayerId } from "parlor";
import { HAND_SIZE, meselo, score, waitingFor, type MeseloState, type TableCard } from "./rules";

/** Deterministic random numbers (mulberry32). */
function seeded(seed = 1) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ctx = (host: PlayerId = "a"): GameContext => ({ rng: seeded(7), host });

function start(players: PlayerId[]): MeseloState {
  return meselo.setup(players, seeded(1), { deck: "demo" });
}

function act(s: MeseloState, player: PlayerId, intent: unknown, host: PlayerId = "a"): MeseloState {
  const r = meselo.applyIntent(s, player, intent, ctx(host));
  if (!r.ok) throw new Error(`${player} ${JSON.stringify(intent)}: ${r.reason}`);
  return r.state;
}

/** The storyteller ends the reveal. */
const next = (s: MeseloState) => act(s, s.storyteller!, { type: "next" });

function rejected(s: MeseloState, player: PlayerId, intent: unknown, host: PlayerId = "a"): string {
  const r = meselo.applyIntent(s, player, intent, ctx(host));
  if (r.ok) throw new Error(`${player} ${JSON.stringify(intent)} was accepted`);
  return r.reason;
}

const teller = (s: MeseloState) => s.storyteller!;
const others = (s: MeseloState) => ("players" in s.phase ? s.phase.players : []).filter((p) => p !== s.storyteller);
const hand = (s: MeseloState, p: PlayerId) => s.hands[p]!;

function tell(s: MeseloState, clue = "dreams") {
  return act(s, teller(s), { type: "tell", card: hand(s, teller(s))[0], clue });
}

function submitAll(s: MeseloState) {
  const n = s.phase.name === "submit" ? s.phase.perPlayer : 1;
  for (const p of others(s)) s = act(s, p, { type: "submit", cards: hand(s, p).slice(0, n) });
  return s;
}

/** Each voter votes for the storyteller's card if `finds` says so, else for another card not their own. */
function voteAll(s: MeseloState, finds: (p: PlayerId) => boolean) {
  if (s.phase.name !== "vote") throw new Error("not voting");
  const table = s.phase.table;
  for (const p of others(s)) {
    const slot = finds(p)
      ? table.findIndex((t) => t.owner === s.storyteller)
      : table.findIndex((t) => t.owner !== s.storyteller && t.owner !== p);
    s = act(s, p, { type: "vote", slot });
  }
  return s;
}

function playRound(s: MeseloState, finds: (p: PlayerId) => boolean = () => true) {
  return voteAll(submitAll(tell(s)), finds);
}

/** Every card is in exactly one place. */
function cardsAccountedFor(s: MeseloState) {
  const all = [...s.drawPile, ...s.discard, ...Object.values(s.hands).flat()];
  const ph = s.phase;
  if (ph.name === "submit") all.push(ph.story);
  if (ph.name === "vote" || ph.name === "reveal") all.push(...ph.table.map((t) => t.card));
  expect(all.length).toBe(84);
  expect(new Set(all).size).toBe(84);
}

describe("setup", () => {
  it("deals six cards each and starts a round", () => {
    const s = start(["a", "b", "c", "d"]);
    expect(s.phase).toMatchObject({ name: "clue", players: ["a", "b", "c", "d"], perPlayer: 1 });
    for (const p of s.seats) expect(hand(s, p)).toHaveLength(HAND_SIZE);
    expect(s.seats).toContain(s.storyteller);
    expect(s.round).toBe(1);
    cardsAccountedFor(s);
  });

  it("gives two cards each in a three-player round", () => {
    expect(start(["a", "b", "c"]).phase).toMatchObject({ perPlayer: 2 });
  });

  it("waits with fewer than three players", () => {
    expect(start(["a", "b"]).phase.name).toBe("waiting");
  });
});

describe("a round", () => {
  it("lets only the storyteller start the next round, unless they are gone", () => {
    let s = voteAll(submitAll(tell(start(["a", "b", "c", "d"]))), () => true);
    const t = teller(s);
    const other = others(s)[0]!;
    expect(rejected(s, other, { type: "next" })).toMatch(/storyteller starts/);
    expect(rejected(s, other, { type: "next" }, other)).toMatch(/storyteller starts/); // not even the host
    const away = meselo.onPresenceChange(s, t, false, ctx());
    expect(act(away, other, { type: "next" }).phase.name).toBe("clue");
    expect(next(s).phase.name).toBe("clue");
  });

  it("keeps the result of every round", () => {
    let s = tell(start(["a", "b", "c", "d"]), "first");
    s = voteAll(submitAll(s), () => true);
    const t1 = teller(s);
    s = next(s);
    s = voteAll(submitAll(tell(s, "second")), () => false);
    expect(s.history.map((h) => [h.round, h.clue])).toEqual([[1, "first"], [2, "second"]]);
    expect(s.history[0]!.storyteller).toBe(t1);
    expect(s.history[1]!.scores).toEqual(s.scores);
    expect(s.history[0]!.table).toHaveLength(4);
    const renamed = meselo.onMemberReplaced(s, t1, "z", ctx());
    expect(renamed.history[0]!.storyteller).toBe("z");
    expect(Object.keys(renamed.history[0]!.scores)).toContain("z");
  });

  it("goes clue → submit → vote → reveal → clue", () => {
    let s = start(["a", "b", "c", "d"]);
    const first = teller(s);
    s = tell(s, "  sleep  ");
    expect(s.phase).toMatchObject({ name: "submit", clue: "sleep" });
    expect(hand(s, first)).toHaveLength(HAND_SIZE - 1);
    s = submitAll(s);
    expect(s.phase.name).toBe("vote");
    if (s.phase.name === "vote") expect(s.phase.table).toHaveLength(4);
    cardsAccountedFor(s);
    s = voteAll(s, (p) => p === others(s)[0]);
    expect(s.phase.name).toBe("reveal");
    s = next(s);
    expect(s.phase.name).toBe("clue");
    expect(s.storyteller).toBe(s.seats[(s.seats.indexOf(first) + 1) % 4]);
    for (const p of s.seats) expect(hand(s, p)).toHaveLength(HAND_SIZE);
    cardsAccountedFor(s);
  });

  it("puts five cards on the table with three players", () => {
    let s = submitAll(tell(start(["a", "b", "c"])));
    expect(s.phase.name === "vote" && s.phase.table.length).toBe(5);
  });

  it("lets players change their submission and vote until the last one acts", () => {
    let s = tell(start(["a", "b", "c", "d"]));
    const [p, q, r] = others(s) as [PlayerId, PlayerId, PlayerId];
    s = act(s, p, { type: "submit", cards: [hand(s, p)[0]] });
    s = act(s, p, { type: "submit", cards: [hand(s, p)[1]] });
    s = act(s, q, { type: "submit", cards: [hand(s, q)[0]] });
    const second = hand(s, p)[1];
    s = act(s, r, { type: "submit", cards: [hand(s, r)[0]] });
    expect(s.phase.name === "vote" && s.phase.table.some((t) => t.owner === p && t.card === second)).toBe(true);
    const table = s.phase.name === "vote" ? s.phase.table : [];
    const notMine = (x: PlayerId) => table.map((t, i) => (t.owner === x ? -1 : i)).filter((i) => i >= 0);
    s = act(s, p, { type: "vote", slot: notMine(p)[0] });
    s = act(s, p, { type: "vote", slot: notMine(p)[1] });
    expect(s.phase.name === "vote" && s.phase.votes[p]).toBe(notMine(p)[1]);
  });

  it("rejects what the rules do not allow", () => {
    let s = start(["a", "b", "c", "d"]);
    const t = teller(s);
    const o = others(s)[0]!;
    expect(rejected(s, o, { type: "tell", card: hand(s, o)[0] })).toMatch(/not your turn/);
    expect(rejected(s, t, { type: "tell", card: hand(s, o)[0] })).toMatch(/not in your hand/);
    expect(rejected(s, t, { type: "tell", card: hand(s, t)[0], clue: "x".repeat(101) })).toMatch(/at most/);
    expect(rejected(s, t, { type: "dance" })).toBe("Unknown action");
    expect(rejected(s, t, null)).toBe("Unknown action");
    s = tell(s);
    expect(rejected(s, t, { type: "submit", cards: [hand(s, t)[0]] })).toMatch(/storyteller/);
    expect(rejected(s, o, { type: "submit", cards: hand(s, o).slice(0, 2) })).toMatch(/one card/);
    expect(rejected(s, o, { type: "submit", cards: [999] })).toMatch(/not in your hand/);
    s = submitAll(s);
    const own = s.phase.name === "vote" ? s.phase.table.findIndex((x) => x.owner === o) : -1;
    expect(rejected(s, o, { type: "vote", slot: own })).toMatch(/your own/);
    expect(rejected(s, o, { type: "vote", slot: 99 })).toMatch(/no such card/);
    expect(rejected(s, t, { type: "vote", slot: 0 })).toMatch(/does not vote/);
    expect(rejected(s, o, { type: "next" })).toMatch(/not over/);
  });

  it("keeps going when the draw pile runs out", () => {
    let s = start(["a", "b", "c", "d", "e", "f", "g", "h"]);
    for (let i = 0; i < 12; i++) {
      s = next(playRound(s));
      for (const p of s.seats) expect(hand(s, p)).toHaveLength(HAND_SIZE);
      cardsAccountedFor(s);
    }
    expect(s.round).toBe(13);
  });
});

describe("scoring", () => {
  const table: TableCard[] = [
    { card: 1, owner: "t" },
    { card: 2, owner: "b" },
    { card: 3, owner: "c" },
    { card: 4, owner: "d" },
  ];

  it("gives the storyteller and the finders 3, and 1 per vote on your card", () => {
    expect(score("t", ["b", "c", "d"], table, { b: 0, c: 1, d: 1 })).toEqual({ t: 3, b: 5, c: 0, d: 0 });
  });

  it("gives everyone else 2 when all find the card", () => {
    expect(score("t", ["b", "c", "d"], table, { b: 0, c: 0, d: 0 })).toEqual({ t: 0, b: 2, c: 2, d: 2 });
  });

  it("gives everyone else 2 plus their votes when nobody finds the card", () => {
    expect(score("t", ["b", "c", "d"], table, { b: 2, c: 1, d: 1 })).toEqual({ t: 0, b: 4, c: 3, d: 2 });
  });

  it("adds the points to the scores at reveal", () => {
    const s = playRound(start(["a", "b", "c", "d"]));
    expect(s.phase.name).toBe("reveal");
    expect(s.scores[teller(s)]).toBe(0);
    for (const p of others(s)) expect(s.scores[p]).toBe(2);
  });
});

describe("skipping", () => {
  it("lets the storyteller skip a player who is online but away", () => {
    let s = tell(start(["a", "b", "c", "d"]));
    const [p, q, r] = others(s) as [PlayerId, PlayerId, PlayerId];
    s = act(s, p, { type: "submit", cards: [hand(s, p)[0]] });
    s = act(s, q, { type: "submit", cards: [hand(s, q)[0]] });
    expect(waitingFor(s)).toEqual([r]);
    expect(rejected(s, p, { type: "skip", player: r }, "nobody")).toMatch(/storyteller or the host/);
    s = act(s, teller(s), { type: "skip", player: r }, "nobody");
    expect(s.phase.name).toBe("vote");
    if (s.phase.name === "vote") expect(s.phase.table).toHaveLength(3);
    expect(hand(s, r)).toHaveLength(HAND_SIZE);
  });

  it("lets anyone in the round skip an offline player", () => {
    let s = tell(start(["a", "b", "c", "d"]));
    const [p, , r] = others(s) as [PlayerId, PlayerId, PlayerId];
    s = meselo.onPresenceChange(s, r, false, ctx());
    expect(s.phase.name).toBe("submit"); // going offline alone skips nobody
    s = act(s, p, { type: "skip", player: r }, "nobody");
    expect(waitingFor(s)).not.toContain(r);
  });

  it("only skips players the phase is waiting for", () => {
    let s = tell(start(["a", "b", "c", "d"]));
    const p = others(s)[0]!;
    s = act(s, p, { type: "submit", cards: [hand(s, p)[0]] });
    expect(rejected(s, teller(s), { type: "skip", player: p })).toMatch(/not waiting/);
  });

  it("passes the turn when the storyteller is skipped, spending no card", () => {
    let s = start(["a", "b", "c", "d"]);
    const t = teller(s);
    const host = t === "a" ? "b" : "a";
    s = act(s, host, { type: "skip", player: t }, host);
    expect(s.phase.name).toBe("clue");
    expect(s.storyteller).toBe(s.seats[(s.seats.indexOf(t) + 1) % 4]);
    expect(hand(s, t)).toHaveLength(HAND_SIZE);
    expect("players" in s.phase && s.phase.players).not.toContain(t);
  });

  it("abandons the round when only the storyteller is left", () => {
    let s = tell(start(["a", "b", "c"]));
    const t = teller(s);
    const [p, q] = others(s) as [PlayerId, PlayerId];
    s = act(s, t, { type: "skip", player: p });
    s = act(s, t, { type: "skip", player: q });
    expect(hand(s, t)).toHaveLength(HAND_SIZE); // the story card came back
    expect(s.phase.name).toBe("waiting"); // p and q sit this restart out
    cardsAccountedFor(s);
  });

  it("finishes the vote without a skipped voter", () => {
    let s = submitAll(tell(start(["a", "b", "c", "d"])));
    const [p, q, r] = others(s) as [PlayerId, PlayerId, PlayerId];
    const table = s.phase.name === "vote" ? s.phase.table : [];
    const story = table.findIndex((t) => t.owner === s.storyteller);
    s = act(s, p, { type: "vote", slot: story });
    s = act(s, q, { type: "vote", slot: table.findIndex((t) => t.owner === r) });
    s = act(s, teller(s), { type: "skip", player: r });
    expect(s.phase.name).toBe("reveal");
    expect(s.scores[teller(s)]).toBe(3);
    expect(s.scores[p]).toBe(3);
    expect(s.scores[r]).toBe(1); // q voted for r's card
  });
});

describe("members", () => {
  it("lets a newcomer watch the current round and play from the next", () => {
    let s = tell(start(["a", "b", "c"]));
    const p = others(s)[0]!;
    s = act(s, p, { type: "submit", cards: hand(s, p).slice(0, 2) });
    const joined = meselo.onMemberJoined(s, "d", ctx());
    expect(joined.seated).toBe(true);
    s = joined.state;
    expect(s.phase).toMatchObject({ name: "submit", perPlayer: 2 });
    expect("players" in s.phase && s.phase.players).not.toContain("d");
    expect(s.scores.d).toBe(0);
    s = next(voteAll(submitAll(s), () => true));
    expect(s.phase).toMatchObject({ name: "clue", perPlayer: 1 });
    expect(hand(s, "d")).toHaveLength(HAND_SIZE);
    cardsAccountedFor(s);
  });

  it("starts a round when a third player comes online", () => {
    let s = playRound(start(["a", "b", "c"]));
    s = meselo.onPresenceChange(s, "c", false, ctx());
    s = next(s);
    expect(s.phase.name).toBe("waiting");
    s = meselo.onPresenceChange(s, "c", true, ctx());
    expect(s.phase.name).toBe("clue");
  });

  it("moves everything to a returning player's new id", () => {
    let s = tell(start(["a", "b", "c", "d"]));
    const p = others(s)[0]!;
    s = act(s, p, { type: "submit", cards: [hand(s, p)[0]] });
    s = meselo.onPresenceChange(s, p, false, ctx());
    const before = hand(s, p);
    s = meselo.onMemberReplaced(s, p, "new", ctx());
    expect(s.seats).toContain("new");
    expect(s.seats).not.toContain(p);
    expect(s.offline).toEqual([]);
    expect(hand(s, "new")).toEqual(before);
    expect(s.phase.name === "submit" && s.phase.submitted.new).toEqual([before[0]]);
    expect(JSON.stringify(s)).not.toContain(`"${p}"`);
  });

  it("makes an observer: skipped if waited for, not dealt in, points kept", () => {
    let s = playRound(start(["a", "b", "c", "d"]));
    s = next(s);
    const o = others(s)[0]!;
    s = tell(s);
    s = meselo.onSeatChange(s, o, false, ctx());
    expect(waitingFor(s)).not.toContain(o);
    const points = s.scores[o];
    s = next(voteAll(submitAll(s), () => true));
    expect(s.phase).toMatchObject({ name: "clue", perPlayer: 2 });
    expect("players" in s.phase && s.phase.players).not.toContain(o);
    expect(s.scores[o]).toBe(points);
    s = meselo.onSeatChange(s, o, true, ctx());
    s = next(playRound(s));
    expect("players" in s.phase && s.phase.players).toContain(o);
  });

  it("removes a member and returns their cards to the discard pile", () => {
    let s = tell(start(["a", "b", "c", "d"]));
    const p = others(s)[0]!;
    s = act(s, p, { type: "submit", cards: [hand(s, p)[0]] });
    s = meselo.onMemberRemoved(s, p, ctx());
    expect(s.seats).not.toContain(p);
    expect(s.scores[p]).toBeUndefined();
    expect(s.phase.name === "submit" && s.phase.submitted[p]).toBeUndefined();
    cardsAccountedFor(s);
    s = next(voteAll(submitAll(s), () => true));
    cardsAccountedFor(s);
  });

  it("passes the turn when the host makes the storyteller an observer", () => {
    let s = start(["a", "b", "c", "d"]);
    const t = teller(s);
    s = meselo.onSeatChange(s, t, false, ctx());
    expect(s.storyteller).not.toBe(t);
    expect(s.phase.name).toBe("clue");
  });
});
