// The room link fragment: #<brokerId>.<secret> (docs/protocol.md §2.1).

export type RoomLink = { brokerId: string; secret: string };

/** Parses a location hash ("#mosquitto.abc…" or without the "#"); null if it is not a room link. */
export function parseRoomLink(hash: string): RoomLink | null {
  const m = /^#?([a-z0-9-]+)\.([A-Za-z0-9_-]{22})$/.exec(hash.trim());
  return m ? { brokerId: m[1]!, secret: m[2]! } : null;
}

export function formatRoomLink(link: RoomLink): string {
  return `${link.brokerId}.${link.secret}`;
}
