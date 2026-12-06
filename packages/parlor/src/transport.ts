/**
 * A pub/sub connection scoped to one room. Topics are suffixes such as
 * "msg" or "presence/<id>"; the transport adds the room prefix.
 * Payloads are already encrypted when they reach the transport.
 */
export interface Transport {
  /** Resolves on the first connection; the transport reconnects by itself afterwards. */
  connect(options: ConnectOptions): Promise<void>;
  publish(topic: string, payload: Uint8Array, options?: PublishOptions): void;
  /**
   * Subscribes to a topic; "#" matches all. `retained` is true for a stored
   * message delivered on subscribing, false for a live one.
   */
  subscribe(topic: string, handler: MessageHandler): void;
  /** Reconnects now if the connection is down and waiting to retry. */
  wake?(): void;
  /** Clean disconnect; the will is not sent. */
  close(): Promise<void>;
}

export type MessageHandler = (topic: string, payload: Uint8Array, retained: boolean) => void;

export type ConnectOptions = {
  roomTopicId: string;
  /** Becomes part of the relay's client id. */
  clientId: string;
  /** Sent by the relay if the connection dies without close(). */
  will?: { topic: string; payload: Uint8Array };
  /** Called after every connection, the first and each reconnection. */
  onConnect?: () => void;
  /** Called when an established connection is lost. */
  onDisconnect?: () => void;
};

export type PublishOptions = {
  retain?: boolean;
  /** At-least-once delivery; default false (at most once). */
  reliable?: boolean;
};

export const topicPrefix = (roomTopicId: string) => `parlor/1/${roomTopicId}/`;

/** MQTT topic filter match for the forms parlor uses: exact, "#", "a/#". */
export function matches(filter: string, topic: string): boolean {
  if (filter === "#") return true;
  if (filter.endsWith("/#")) return topic === filter.slice(0, -2) || topic.startsWith(filter.slice(0, -1));
  return filter === topic;
}
