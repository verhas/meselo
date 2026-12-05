// Room secret, topic id, key and payload encryption (docs/protocol.md §2).

const enc = new TextEncoder();
const dec = new TextDecoder();

export function toBase64Url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const s = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

export function randomBase64Url(bytes: number): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export type RoomKeys = {
  /** The only thing the broker sees; reveals nothing about the key. */
  topicId: string;
  key: CryptoKey;
};

/**
 * PBKDF2 rounds. A room code has only 55 random bits, so deriving must be
 * slow: guessing codes offline from topic ids seen on the public broker then
 * costs 2^55 × this many hashes. About 0.1 s for a member.
 */
export const KDF_ROUNDS = 200_000;

/** Topic id and key of a normalized room code (link.ts). */
export async function deriveRoomKeys(code: string): Promise<RoomKeys> {
  const material = await crypto.subtle.importKey("raw", enc.encode(code), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "PBKDF2", hash: "SHA-256", salt: enc.encode("parlor-room-v1"), iterations: KDF_ROUNDS },
      material,
      384,
    ),
  );
  const key = await crypto.subtle.importKey("raw", bits.slice(16), "AES-GCM", false, ["encrypt", "decrypt"]);
  return { topicId: toBase64Url(bits.slice(0, 12)), key };
}

/** IV (12 random bytes) ‖ AES-GCM ciphertext of the JSON. */
export async function seal(key: CryptoKey, value: unknown): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(value))),
  );
  return concat(iv, data);
}

/** The JSON inside a sealed payload, or undefined if it does not decrypt or parse. */
export async function unseal(key: CryptoKey, payload: Uint8Array): Promise<unknown> {
  if (payload.length <= 12) return undefined;
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: payload.slice(0, 12) },
      key,
      payload.slice(12),
    );
    return JSON.parse(dec.decode(plain));
  } catch {
    return undefined;
  }
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}
