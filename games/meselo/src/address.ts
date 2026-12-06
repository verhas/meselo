// The page address of a room: "#<code>" invites to it; "#<code>/<name>/..."
// also names the players of this tab, so that a reload, or the address
// opened again, joins them by themselves. Someone who copies the address
// while those players are in the room is told that the name is taken.

import { normalizeRoomCode } from "parlor";

export function parseHash(hash: string): { code: string | null; names: string[] } {
  const [first = "", ...rest] = hash.replace(/^#/, "").split("/");
  const names = rest
    .map((n) => {
      try {
        return decodeURIComponent(n).trim();
      } catch {
        return "";
      }
    })
    .filter((n) => n.length > 0);
  return { code: normalizeRoomCode(first), names };
}

export function roomHash(code: string, names: readonly string[]): string {
  return "#" + [code, ...names.map(encodeURIComponent)].join("/");
}
