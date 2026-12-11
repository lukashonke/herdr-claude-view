#!/bin/sh
# Renders the app icon PNGs from their SVG sources in assets/brand (needs resvg: brew install resvg).
# Run it after editing an SVG there, then `npm run prebuild` so Android picks the new files up.
set -eu
cd "$(dirname "$0")/../assets"
resvg brand/icon.svg icon.png
resvg brand/bg.svg android-icon-background.png
resvg brand/fg.svg android-icon-foreground.png
resvg brand/mono.svg android-icon-monochrome.png
resvg brand/splash.svg splash-icon.png
