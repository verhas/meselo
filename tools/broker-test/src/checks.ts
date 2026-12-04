// Broker checks, shared by the browser page and the command line runner.

import mqtt, { type IClientOptions, type MqttClient } from "mqtt";
import type { Broker } from "./brokers.ts";

export const CHECKS = ["connect", "roundtrip", "payload", "retain", "will"] as const;
export type CheckName = (typeof CHECKS)[number];

export const CHECK_LABELS: Record<CheckName, string> = {
  connect: "Connect (wss)",
  roundtrip: "Round trip (QoS 1, median of 5)",
  payload: "64 KiB binary payload",
  retain: "Retained message",
  will: "Last Will on dropped connection",
};

export type CheckResult = { ok: boolean; ms?: number; detail?: string };
export type Report = (check: CheckName, result: CheckResult) => void;

const TIMEOUT_MS = 10_000;
const WILL_TIMEOUT_MS = 40_000; // covers detection by keepalive (15 s × 1.5) too

function randomId(bytes = 8): string {
  const b = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

function connect(broker: Broker, extra: Partial<IClientOptions> = {}): Promise<MqttClient> {
  return new Promise((resolve, reject) => {
    const client = mqtt.connect(broker.url, {
      clientId: `parlor-test-${randomId(6)}`,
      username: broker.username,
      password: broker.password,
      protocolVersion: 4,
      clean: true,
      keepalive: 15,
      reconnectPeriod: 0,
      connectTimeout: TIMEOUT_MS,
      ...extra,
    });
    const fail = (reason: string) => {
      clearTimeout(timer);
      client.end(true);
      reject(new Error(reason));
    };
    const timer = setTimeout(() => fail("timeout"), TIMEOUT_MS);
    client.once("connect", () => {
      clearTimeout(timer);
      resolve(client);
    });
    client.once("error", (e) => fail(e.message || "error"));
    client.once("close", () => fail("connection closed"));
  });
}

type Received = { payload: Uint8Array; retain: boolean };

/** Resolves with the next message on `topic` that satisfies `accept`. */
function nextMessage(
  client: MqttClient,
  topic: string,
  accept: (m: Received) => boolean = () => true,
  timeoutMs = TIMEOUT_MS,
): Promise<Received> {
  return new Promise((resolve, reject) => {
    const onMessage = (t: string, payload: Uint8Array, packet: { retain?: boolean }) => {
      if (t !== topic) return;
      const m = { payload: new Uint8Array(payload), retain: !!packet.retain };
      if (!accept(m)) return;
      cleanup();
      resolve(m);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("no message within " + timeoutMs / 1000 + " s"));
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      client.off("message", onMessage);
    };
    client.on("message", onMessage);
  });
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? NaN;
}

async function timed<T>(f: () => Promise<T>): Promise<[T, number]> {
  const t0 = performance.now();
  const r = await f();
  return [r, Math.round(performance.now() - t0)];
}

/** Runs all checks against one broker, reporting each result as it completes. */
export async function checkBroker(broker: Broker, report: Report): Promise<void> {
  const base = `parlor-test/${randomId()}`;
  const clients: MqttClient[] = [];
  const open = async (extra?: Partial<IClientOptions>) => {
    const c = await connect(broker, extra);
    clients.push(c);
    return c;
  };
  const run = async (name: CheckName, f: () => Promise<CheckResult>) => {
    if (!a.connected || !b.connected) {
      report(name, { ok: false, detail: "connection lost in an earlier check" });
      return;
    }
    try {
      report(name, await f());
    } catch (e) {
      report(name, { ok: false, detail: e instanceof Error ? e.message : String(e) });
    }
  };

  let a: MqttClient, b: MqttClient;
  try {
    const [client, ms] = await timed(() => open());
    a = client;
    b = await open();
    report("connect", { ok: true, ms });
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    for (const name of CHECKS) report(name, { ok: false, detail: name === "connect" ? detail : "not connected" });
    clients.forEach((c) => c.end(true));
    return;
  }

  try {
    await run("roundtrip", async () => {
      const topic = `${base}/rt`;
      await b.subscribeAsync(topic, { qos: 1 });
      const times: number[] = [];
      for (let i = 0; i < 5; i++) {
        const token = randomId();
        const [, ms] = await timed(async () => {
          await Promise.all([
            nextMessage(b, topic, (m) => dec.decode(m.payload) === token),
            a.publishAsync(topic, token, { qos: 1 }),
          ]);
        });
        times.push(ms);
      }
      return { ok: true, ms: median(times) };
    });

    await run("payload", async () => {
      const topic = `${base}/big`;
      await b.subscribeAsync(topic, { qos: 1 });
      const data = new Uint8Array(64 * 1024);
      for (let i = 0; i < data.length; i += 65536) crypto.getRandomValues(data.subarray(i, i + 65536));
      const [[m], ms] = await timed(() =>
        Promise.all([nextMessage(b, topic), a.publishAsync(topic, data as unknown as Buffer, { qos: 1 })]),
      );
      return sameBytes(m.payload, data)
        ? { ok: true, ms }
        : { ok: false, detail: `received ${m.payload.length} bytes, content differs` };
    });

    await run("retain", async () => {
      const topic = `${base}/state`;
      const token = randomId();
      await a.publishAsync(topic, token, { qos: 1, retain: true });
      const c = await open();
      const [[m], ms] = await timed(() =>
        Promise.all([nextMessage(c, topic), c.subscribeAsync(topic, { qos: 1 })]),
      );
      await a.publishAsync(topic, "", { qos: 1, retain: true }); // clear it
      if (dec.decode(m.payload) !== token) return { ok: false, detail: "wrong content" };
      if (!m.retain) return { ok: false, detail: "delivered without retain flag" };
      return { ok: true, ms };
    });

    await run("will", async () => {
      const topic = `${base}/will`;
      const token = randomId();
      await b.subscribeAsync(topic, { qos: 1 });
      const w = await open({ will: { topic, payload: enc.encode(token) as unknown as Buffer, qos: 1, retain: false } });
      const got = nextMessage(b, topic, (m) => dec.decode(m.payload) === token, WILL_TIMEOUT_MS);
      const t0 = performance.now();
      w.end(true); // drops the socket without DISCONNECT, as a crashed tab would
      await got;
      return { ok: true, ms: Math.round(performance.now() - t0) };
    });
  } finally {
    clients.forEach((c) => c.end(true));
  }
}

export function formatResult(r: CheckResult): string {
  if (r.ok) return r.ms === undefined ? "ok" : `ok ${r.ms} ms`;
  return `FAIL ${r.detail ?? ""}`.trim();
}
