// An in-memory relay: several transports on one hub, as if on one broker.
// For tests, and for trying a game without a network.

import { matches, topicPrefix, type ConnectOptions, type MessageHandler, type PublishOptions, type Transport } from "./transport";

export class MemoryHub {
  private readonly retained = new Map<string, Uint8Array>();
  private readonly clients = new Set<MemoryTransport>();
  /** Set to make every new connection fail (an unreachable broker). */
  down = false;

  transport(): MemoryTransport {
    return new MemoryTransport(this);
  }

  /** @internal */
  attach(client: MemoryTransport) {
    this.clients.add(client);
  }

  /** @internal */
  detach(client: MemoryTransport) {
    this.clients.delete(client);
  }

  /** @internal Full topic. */
  publish(topic: string, payload: Uint8Array, retain: boolean) {
    if (retain) {
      if (payload.length === 0) this.retained.delete(topic);
      else this.retained.set(topic, payload);
    }
    for (const c of [...this.clients]) setTimeout(() => c.deliver(topic, payload, false), 0);
  }

  /** @internal */
  retainedFor(prefix: string): [string, Uint8Array][] {
    return [...this.retained].filter(([t]) => t.startsWith(prefix));
  }
}

export class MemoryTransport implements Transport {
  private options: ConnectOptions | null = null;
  private prefix = "";
  private readonly handlers: { filter: string; handler: MessageHandler }[] = [];
  private connected = false;

  constructor(private readonly hub: MemoryHub) {}

  async connect(options: ConnectOptions): Promise<void> {
    if (this.hub.down) throw new Error("memory hub: down");
    this.options = options;
    this.prefix = topicPrefix(options.roomTopicId);
    this.connected = true;
    this.hub.attach(this);
    setTimeout(() => options.onConnect?.(), 0);
  }

  publish(topic: string, payload: Uint8Array, options: PublishOptions = {}): void {
    if (this.connected) this.hub.publish(this.prefix + topic, payload, !!options.retain);
  }

  subscribe(topic: string, handler: MessageHandler): void {
    this.handlers.push({ filter: topic, handler });
    for (const [t, p] of this.hub.retainedFor(this.prefix)) {
      const suffix = t.slice(this.prefix.length);
      if (matches(topic, suffix)) setTimeout(() => this.connected && handler(suffix, p, true), 0);
    }
  }

  async close(): Promise<void> {
    this.connected = false;
    this.hub.detach(this);
  }

  /** Simulates a dead connection: the hub publishes the will. */
  drop(): void {
    if (!this.connected) return;
    this.connected = false;
    this.hub.detach(this);
    const will = this.options?.will;
    if (will) this.hub.publish(this.prefix + will.topic, will.payload, false);
    this.options?.onDisconnect?.();
  }

  /** Simulates the relay connection coming back, with subscriptions and retained messages. */
  restore(): void {
    if (this.connected || !this.options) return;
    this.connected = true;
    this.hub.attach(this);
    for (const [t, p] of this.hub.retainedFor(this.prefix)) this.deliver(t, p, true);
    const options = this.options;
    setTimeout(() => options.onConnect?.(), 0);
  }

  /** Simulates a relay that publishes the will after the client is already back. */
  lateWill(): void {
    const will = this.options?.will;
    if (will) this.hub.publish(this.prefix + will.topic, will.payload, false);
  }

  /** @internal */
  deliver(topic: string, payload: Uint8Array, retained: boolean) {
    if (!this.connected || !topic.startsWith(this.prefix)) return;
    const suffix = topic.slice(this.prefix.length);
    for (const h of this.handlers) if (matches(h.filter, suffix)) h.handler(suffix, payload, retained);
  }
}
