// The built-in relay list (docs/brokers.md). A room code names its broker
// by `code`, its first character, so codes are never reused for a different
// server.

export type Broker = {
  id: string;
  /** One character of the room code alphabet (link.ts). */
  code: string;
  name: string;
  url: string;
  username?: string;
  password?: string;
};

/** In order of preference: a new room uses the first one it can reach. */
export const BROKERS: readonly Broker[] = [
  { id: "mosquitto", code: "m", name: "Mosquitto test", url: "wss://test.mosquitto.org:8081/mqtt" },
  // Second: its IPv6 addresses do not answer on 8884, so IPv6 networks wait ~7.5 s.
  { id: "hivemq", code: "h", name: "HiveMQ public", url: "wss://broker.hivemq.com:8884/mqtt" },
  // Last resort: no retained messages; the protocol works without them.
  { id: "emqx", code: "e", name: "EMQX public", url: "wss://broker.emqx.io:8084/mqtt" },
];

/** The broker a room code names. */
export function brokerOfCode(code: string, brokers: readonly Broker[] = BROKERS): Broker | undefined {
  return brokers.find((b) => b.code === code[0]);
}
