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

/** A new room secret: 16 random bytes, base64url (22 characters). */
export function newSecret(): string {
  return randomBase64Url(16);
}

export type RoomKeys = {
  /** The only thing the broker sees; reveals nothing about the key. */
  topicId: string;
  key: CryptoKey;
};

export async function deriveRoomKeys(secret: string): Promise<RoomKeys> {
  const raw = fromBase64Url(secret);
  const hash = new Uint8Array(
    await crypto.subtle.digest("SHA-256", concat(enc.encode("parlor-topic:"), raw)),
  );
  const ikm = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: enc.encode("parlor-key") },
    ikm,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  return { topicId: toBase64Url(hash).slice(0, 16), key };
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
