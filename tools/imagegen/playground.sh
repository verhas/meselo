#!/bin/bash
# Generates demo card images from prompts.md by driving the Image Playground
# app with cliclick. Apple offers no unattended API on macOS 27, so this
# clicks and pastes like a person would. Do not use the mouse while it runs.
#
# Usage: tools/imagegen/playground.sh [first] [last]     e.g. 31 84
# Output: art/demo/demo-NNN.png (existing files are kept); then make the card
# set with tools/imagegen/deck.sh art/demo demo
#
# Requirements: cliclick (brew install cliclick); Accessibility permission for
# the terminal app (System Settings > Privacy & Security > Accessibility).

set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
PROMPTS="$ROOT/prompts.md"
OUT="$ROOT/art/demo"
FIRST=${1:-1}
LAST=${2:-84}
TIMEOUT=180   # seconds to wait for one image

APP="Image Playground"
WIN_W=900; WIN_H=752
# Positions relative to the window's top-left corner, for a 900x752 window.
FIELD_DX=607; FIELD_DY=378    # middle of the "Describe an image" panel
SUBMIT_DX=842; SUBMIT_DY=607  # submit arrow, bottom right of the panel
IMAGE_DX=610; IMAGE_DY=376    # middle of the finished image

mkdir -p "$OUT"

# Image Playground ignores instant clicks; move first, then press slowly.
click() {
  cliclick "m:$1,$2"; sleep 0.4
  cliclick -w 150 "dd:$1,$2" "du:$1,$2"
}

# Average colour "r g b" of a 6x6 point area around a screen point.
color_at() {
  local bmp; bmp=$(mktemp -t imagegen).bmp
  screencapture -x -t bmp -R$(( $1-3 )),$(( $2-3 )),6,6 "$bmp"
  python3 -I -c '
import struct, sys
d = open(sys.argv[1], "rb").read()
off = struct.unpack_from("<I", d, 10)[0]
w, h = struct.unpack_from("<ii", d, 18)
step = struct.unpack_from("<H", d, 28)[0] // 8
row = ((w * step + 3) // 4) * 4
px = [d[off + y * row + x * step: off + y * row + x * step + 3] for y in range(abs(h)) for x in range(w)]
print(*(sum(p[i] for p in px) // len(px) for i in (2, 1, 0)))
' "$bmp"
  rm -f "$bmp"
}

# The submit arrow is blue only while the panel holds text to send.
submit_is_blue() {
  local r g b
  read -r r g b < <(color_at $((WX+SUBMIT_DX)) $((WY+SUBMIT_DY)))
  [ "$b" -gt 230 ] && [ "$r" -lt 160 ]
}

ui() { osascript -e "tell application \"System Events\" to tell process \"$APP\" to $1"; }

prompt_for() {
  sed -n "s/^\*\*demo-$(printf %03d "$1")\.\*\* //p" "$PROMPTS"
}

# Prints "yes" when the main pane shows a finished image whose title starts
# with the given text (the first 25 characters of the prompt).
image_ready() {
  osascript - "$1" <<'APPLESCRIPT'
on run argv
  set want to item 1 of argv
  try
    tell application "System Events" to tell process "Image Playground"
      set pane to group 2 of splitter group 1 of group 1 of window 1
      set heading to value of static text 1 of pane as text
      set roles to role of UI elements of scroll area 1 of UI element 1 of scroll area 1 of pane
    end tell
    if heading starts with want and roles contains "AXImage" then return "yes"
  end try
  return "no"
end run
APPLESCRIPT
}

save_clipboard_png() {
  osascript - "$1" <<'APPLESCRIPT'
on run argv
  set f to open for access (POSIX file (item 1 of argv)) with write permission
  set eof f to 0
  write (the clipboard as «class PNGf») to f
  close access f
end run
APPLESCRIPT
}

osascript -e "tell application \"$APP\" to activate"
sleep 1.5
ui "set size of window 1 to {$WIN_W, $WIN_H}"
POS=$(ui "get position of window 1")
WX=${POS%%,*}; WY=${POS##*, }

failed=0
for n in $(seq "$FIRST" "$LAST"); do
  id=$(printf "demo-%03d" "$n")
  file="$OUT/$id.png"
  if [ -f "$file" ]; then echo "$id: exists, skipped"; continue; fi
  prompt=$(prompt_for "$n")
  if [ -z "$prompt" ]; then echo "$id: no prompt in prompts.md"; failed=$((failed+1)); continue; fi

  start=$(date +%s)
  osascript -e "tell application \"$APP\" to activate"
  sleep 0.5
  ui 'click menu item "New Image" of menu 1 of menu bar item "File" of menu bar 1' >/dev/null
  sleep 1.5

  # The first click into the panel sometimes does not take focus: paste until
  # the arrow turns blue, never more than once into a focused field.
  printf '%s' "$prompt" | pbcopy
  for try in 1 2 3 4 5; do
    submit_is_blue && break
    click $((WX+FIELD_DX)) $((WY+FIELD_DY))
    sleep 0.7
    cliclick kd:cmd t:v ku:cmd
    sleep 1
  done
  if ! submit_is_blue; then
    echo "$id: FAILED, could not enter the prompt"; failed=$((failed+1)); continue
  fi

  # Click the arrow until the panel goes away (generation started).
  for try in 1 2 3; do
    click $((WX+SUBMIT_DX)) $((WY+SUBMIT_DY))
    sleep 3
    submit_is_blue || break
  done

  ready=no
  while [ $(( $(date +%s) - start )) -lt $TIMEOUT ]; do
    sleep 3
    ready=$(image_ready "${prompt:0:25}")
    [ "$ready" = yes ] && break
  done
  if [ "$ready" != yes ]; then
    echo "$id: FAILED, no image after ${TIMEOUT}s"; failed=$((failed+1)); continue
  fi
  sleep 1

  printf '' | pbcopy
  click $((WX+IMAGE_DX)) $((WY+IMAGE_DY))
  sleep 0.4
  cliclick kd:cmd t:c ku:cmd
  sleep 1
  if save_clipboard_png "$file" 2>/dev/null && [ -s "$file" ]; then
    echo "$id: ok ($(( $(date +%s) - start ))s)"
  else
    rm -f "$file"
    echo "$id: FAILED, could not copy the image"; failed=$((failed+1))
  fi
done
echo "Done, $failed failed."
[ "$failed" -eq 0 ]
