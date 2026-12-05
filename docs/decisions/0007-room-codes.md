# 0007 Room codes people can read out

Status: accepted (2026-12-05); replaces the room link of 0005

Players start from the general page: one creates a room, the others join it
by typing the room code they got by chat or heard on the call. The first link
format, `#<brokerId>.<22 characters of base64url>`, could be pasted but not
dictated.

Decision: a 12-character code such as `m7k2-x9qd-4tbn` (details in
[../protocol.md](../protocol.md) §2.1).

- Lowercase letters and digits only, without the easily confused `i l o u`;
  typing is forgiving about case, spaces, dashes, `i`/`l`/`o`.
- The first character names the broker, so a code is complete by itself.
- 55 random bits. To keep that safe against guessing from topic ids on the
  public broker, topic id and key come from PBKDF2 with 200 000 rounds
  instead of a plain hash and HKDF.
- The same code in the URL fragment is the room link, for sharing by chat.

Rejected: words (four words of a 2048 list give only 44 bits and need a word
list per language); longer codes (no longer dictated comfortably).
