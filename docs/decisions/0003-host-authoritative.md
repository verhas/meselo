# 0003 Host-authoritative state

Status: accepted (2026-12-04)

The room creator acts as host: it validates intents against the rules and
broadcasts the full state. The full state lets any client take over when the
host leaves. Rules are pure functions so the takeover is deterministic.
