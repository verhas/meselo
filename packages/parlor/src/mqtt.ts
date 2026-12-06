// Transport over MQTT on secure WebSocket (docs/protocol.md §2.4).

import mqtt, { type MqttClient } from "mqtt";
import type { Broker } from "./brokers";
import { matches, topicPrefix, type ConnectOptions, type MessageHandler, type PublishOptions, type Transport } from "./transport";

const CONNECT_TIMEOUT_MS = 10_000;

export class MqttTransport implements Transport {
  private client: MqttClient | null = null;
  private prefix = "";
  private readonly handlers: { filter: string; handler: MessageHandler }[] = [];

  constructor(private readonly broker: Broker) {}

  connect(options: ConnectOptions): Promise<void> {
    this.prefix = topicPrefix(options.roomTopicId);
    return new Promise((resolve, reject) => {
      const client = mqtt.connect(this.broker.url, {
        clientId: `parlor-${options.clientId}`,
        username: this.broker.username,
        password: this.broker.password,
        protocolVersion: 4,
        clean: true,
        keepalive: 15,
        reconnectPeriod: 2_000,
        connectTimeout: CONNECT_TIMEOUT_MS,
        will: options.will && {
          topic: this.prefix + options.will.topic,
          payload: options.will.payload as unknown as Buffer,
          qos: 1,
          retain: false,
        },
      });
      let first = true;
      const fail = (reason: string) => {
        if (!first) return;
        first = false;
        clearTimeout(timer);
        client.end(true);
        reject(new Error(`${this.broker.name}: ${reason}`));
      };
      const timer = setTimeout(() => fail("timeout"), CONNECT_TIMEOUT_MS);
      client.on("connect", () => {
        if (first) {
          first = false;
          clearTimeout(timer);
          this.client = client;
          resolve();
        }
        options.onConnect?.();
      });
      client.on("error", (e) => fail(e.message || "error"));
      client.on("close", () => (first ? fail("connection closed") : options.onDisconnect?.()));
      client.on("message", (topic, payload, packet) => {
        if (!topic.startsWith(this.prefix)) return;
        const suffix = topic.slice(this.prefix.length);
        const bytes = new Uint8Array(payload);
        for (const h of this.handlers) {
          if (matches(h.filter, suffix)) h.handler(suffix, bytes, !!packet.retain);
        }
      });
    });
  }

  publish(topic: string, payload: Uint8Array, options: PublishOptions = {}): void {
    this.client?.publish(this.prefix + topic, payload as unknown as Buffer, {
      qos: options.reliable ? 1 : 0,
      retain: !!options.retain,
    });
  }

  subscribe(topic: string, handler: MessageHandler): void {
    this.handlers.push({ filter: topic, handler });
    // Subscriptions are restored on reconnection by mqtt.js (resubscribe).
    this.client?.subscribe(this.prefix + topic, { qos: 1 });
  }

  wake(): void {
    const c = this.client;
    // A retry timer is pending only between attempts; never cut an attempt short.
    if (c && !c.connected && (c as unknown as { reconnectTimer: unknown }).reconnectTimer) c.reconnect();
  }

  close(): Promise<void> {
    const client = this.client;
    this.client = null;
    return client ? client.endAsync().then(() => undefined) : Promise.resolve();
  }
}
