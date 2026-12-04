/**
 * A pub/sub connection scoped to one room. Topics are suffixes such as
 * "msg" or "presence/<id>"; the transport adds the room prefix.
 * Payloads are already encrypted when they reach the transport.
 */
export interface Transport {
  connect(options: ConnectOptions): Promise<void>;
  publish(topic: string, payload: Uint8Array, options?: PublishOptions): void;
  /** Subscribes to a topic; a trailing "/#" matches all subtopics. */
  subscribe(topic: string, handler: (topic: string, payload: Uint8Array) => void): void;
  /** Clean disconnect; the will is not sent. */
  close(): Promise<void>;
}

export type ConnectOptions = {
  roomTopicId: string;
  /** Sent by the relay if the connection dies without close(). */
  will?: { topic: string; payload: Uint8Array };
};

export type PublishOptions = {
  retain?: boolean;
  /** At-least-once delivery; default false (at most once). */
  reliable?: boolean;
};
