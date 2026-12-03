#!/usr/bin/env bash
# Renders the store images in src/ to PNGs with headless Chromium.
#   images/                 the main design (dark, split layout)
#   images/alt-ink/         same layouts, "Ink & paper" manga-page theme
#   images/alt-spotlight/   centered "Spotlight" layouts (src/spotlight-*.html)
# Usage: ./render.sh   (needs chromium or google-chrome-stable, and network for Google Fonts)
set -euo pipefail
cd "$(dirname "$0")"
BROWSER=$(command -v chromium || command -v google-chrome-stable || command -v google-chrome)

render() { # page out width height [query]
  mkdir -p "$(dirname "images/$2.png")"
  "$BROWSER" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
    --allow-file-access-from-files --virtual-time-budget=4000 \
    --window-size="$3,$4" --screenshot="$PWD/images/$2.png" "file://$PWD/src/$1.html${5:-}" 2>/dev/null
  # Store requires 24-bit PNG (no alpha)
  if command -v magick >/dev/null; then magick "images/$2.png" -background '#0b1120' -alpha remove -alpha off "images/$2.png"; fi
  echo "images/$2.png ($3x$4)"
}

for i in 1 2 3 4 5; do
  render "screenshot-$i" "screenshot-$i" 1280 800
  render "screenshot-$i" "alt-ink/screenshot-$i" 1280 800 '?theme=ink'
  render "spotlight-$i" "alt-spotlight/screenshot-$i" 1280 800
done
render promo-small promo-small 440 280
render promo-small alt-ink/promo-small 440 280 '?theme=ink'
render promo-marquee promo-marquee 1400 560
render promo-marquee alt-ink/promo-marquee 1400 560 '?theme=ink'
render spotlight-marquee alt-spotlight/promo-marquee 1400 560
