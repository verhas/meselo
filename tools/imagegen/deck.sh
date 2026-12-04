#!/bin/bash
# Makes a card set from a directory of source images: converts every PNG or
# JPEG to WebP and numbers them card-001.webp, card-002.webp, ... in the
# order of their file names, into games/meselo/public/decks/<set>/.
#
# Usage: tools/imagegen/deck.sh SOURCE-DIR SET-ID ["Set name"]
#   e.g. tools/imagegen/deck.sh art/demo demo "Demo (placeholder art)"
#
# The set's directory is emptied of card-*.webp first, so removed or
# reordered sources do not leave stale cards. deck.json is written only when a
# name is given or none exists yet; then add its "license" line and a LICENSE
# file by hand (the build refuses a set without them). Requires ImageMagick (brew install imagemagick).

set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
SRC=${1:?usage: deck.sh SOURCE-DIR SET-ID [\"Set name\"]}
ID=${2:?usage: deck.sh SOURCE-DIR SET-ID [\"Set name\"]}
NAME=${3:-}
SIZE=1024      # longest side in pixels
QUALITY=82

[[ "$ID" =~ ^[a-z0-9][a-z0-9-]*$ ]] || { echo "set id: lowercase letters, digits and -" >&2; exit 2; }
OUT="$ROOT/games/meselo/public/decks/$ID"
mkdir -p "$OUT"
rm -f "$OUT"/card-*.webp

shopt -s nullglob nocaseglob
n=0
for f in "$SRC"/*.png "$SRC"/*.jpg "$SRC"/*.jpeg; do
  case "$(basename "$f")" in *-alt.*) continue ;; esac   # variants kept aside
  n=$((n+1))
  # Keep the XMP metadata: it labels AI-generated images (IPTC
  # DigitalSourceType), and Apple's terms forbid removing that label.
  magick "$f" -resize "${SIZE}x${SIZE}>" +profile '!xmp,*' -quality $QUALITY "$OUT/$(printf card-%03d.webp $n)"
done
[ $n -gt 0 ] || { echo "no PNG or JPEG files in $SRC" >&2; exit 1; }

if [ -n "$NAME" ] || [ ! -f "$OUT/deck.json" ]; then
  printf '{\n  "name": %s\n}\n' "$(python3 -I -c 'import json,sys; print(json.dumps(sys.argv[1], ensure_ascii=False))' "${NAME:-$ID}")" > "$OUT/deck.json"
fi
echo "$ID: $n cards in ${OUT#$ROOT/}"
