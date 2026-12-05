// Room codes (docs/protocol.md §2.1): 12 characters a person can read out,
// e.g. "m7k2-x9qd-4tbn". The first names the broker, the other 11 are random.

/** Crockford's base32 alphabet: no i, l, o, u. */
export const CODE_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
export const CODE_LENGTH = 12;

/**
 * The canonical form of a typed or pasted room code (lowercase, no
 * separators; i and l read as 1, o as 0), or null if it is not one. Accepts a
 * whole link too: whatever follows "#".
 */
export function normalizeRoomCode(text: string): string | null {
  const raw = text.includes("#") ? text.slice(text.lastIndexOf("#") + 1) : text;
  const code = raw
    .toLowerCase()
    .replace(/[\s\-_.]/g, "")
    .replace(/[il]/g, "1")
    .replace(/o/g, "0");
  if (code.length !== CODE_LENGTH) return null;
  for (const c of code) if (!CODE_ALPHABET.includes(c)) return null;
  return code;
}

/** "m7k2x9qd4tbn" → "m7k2-x9qd-4tbn". */
export function formatRoomCode(code: string): string {
  return code.match(/.{1,4}/g)!.join("-");
}

/** A new random code on the broker with letter `broker`. */
export function newRoomCode(broker: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(CODE_LENGTH - 1));
  return broker + Array.from(bytes, (b) => CODE_ALPHABET[b % 32]).join("");
}
