// The built-in relay list (docs/brokers.md). A room link names a broker by
// id, so ids are never reused for a different server.

export type Broker = {
  id: string;
  name: string;
  url: string;
  username?: string;
  password?: string;
};

/** In order of preference: a new room uses the first one it can reach. */
export const BROKERS: readonly Broker[] = [
  { id: "mosquitto", name: "Mosquitto test", url: "wss://test.mosquitto.org:8081/mqtt" },
  // Second: its IPv6 addresses do not answer on 8884, so IPv6 networks wait ~7.5 s.
  { id: "hivemq", name: "HiveMQ public", url: "wss://broker.hivemq.com:8884/mqtt" },
  // Last resort: no retained messages; the protocol works without them.
  { id: "emqx", name: "EMQX public", url: "wss://broker.emqx.io:8084/mqtt" },
];

export function findBroker(id: string, brokers: readonly Broker[] = BROKERS): Broker | undefined {
  return brokers.find((b) => b.id === id);
}
