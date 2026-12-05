// Against the real public brokers: PARLOR_LIVE=1 npx vitest run room.live
import { describe, expect, it } from "vitest";
import { BROKERS } from "./brokers";
import type { GameDefinition } from "./game";
import { Room, type KeyValueStore } from "./room";

const live = !!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.PARLOR_LIVE;

const game: GameDefinition<{ n: number }, unknown, null> = {
  id: "parlor-live-test",
  version: 1,
  minPlayers: 2,
  maxPlayers: 2,
  defaultSettings: () => null,
  checkSettings: () => ({ ok: true, settings: null }),
  setup: () => ({ n: 0 }),
  applyIntent: (s) => ({ ok: true, state: { n: s.n + 1 } }),
  onMemberJoined: (s) => ({ state: s, seated: false }),
  onMemberReplaced: (s) => s,
  onPresenceChange: (s) => s,
  onSeatChange: (s) => s,
  onMemberRemoved: (s) => s,
};

function storage(): KeyValueStore {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
}

function until(room: Room, test: (r: Room) => boolean, ms = 15_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout; status ${room.status}`)), ms);
    const check = () => test(room) && (clearTimeout(t), clearInterval(i), resolve());
    const i = setInterval(check, 50);
  });
}

describe.skipIf(!live)("live brokers", () => {
  for (const broker of BROKERS) {
    it(`runs a room on ${broker.name}`, { timeout: 60_000 }, async () => {
      const t0 = Date.now();
      const host = await Room.open({ game, name: "Host", brokers: [broker], storage: storage() });
      await until(host, (r) => r.isHost);
      const guest = await Room.open({ game, name: "Guest", code: host.code, storage: storage() });
      await until(host, (r) => r.state!.pending.length === 1);
      host.session({ type: "admit", player: guest.self });
      await until(guest, (r) => r.status === "member");
      guest.session({ type: "start" });
      await until(guest, (r) => r.state?.phase === "playing");
      guest.play({});
      await until(host, (r) => (r.state!.game as { n: number }).n === 1);
      console.log(`${broker.name}: created, joined, admitted, played in ${Date.now() - t0} ms`);
      await guest.leave();
      await host.leave();
      expect(true).toBe(true);
    });
  }
});
