export type Broker = {
  id: string;
  name: string;
  url: string;
  username?: string;
  password?: string;
};

/** Candidate public brokers, all over secure WebSocket. */
export const CANDIDATES: Broker[] = [
  { id: "hivemq", name: "HiveMQ public", url: "wss://broker.hivemq.com:8884/mqtt" },
  { id: "emqx", name: "EMQX public", url: "wss://broker.emqx.io:8084/mqtt" },
  { id: "mosquitto", name: "Mosquitto test", url: "wss://test.mosquitto.org:8081/mqtt" },
  { id: "eclipse", name: "Eclipse projects", url: "wss://mqtt.eclipseprojects.io:443/mqtt" },
  {
    id: "shiftr",
    name: "shiftr.io public",
    url: "wss://public.cloud.shiftr.io",
    username: "public",
    password: "public",
  },
];
