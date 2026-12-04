#!/bin/sh
# usage: ./shoot.sh name.png "url"   (dev server must be running on 5179)
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu --hide-scrollbars \
  --force-prefers-reduced-motion --virtual-time-budget=9000 --window-size=${W:-1440},${H:-900} \
  --screenshot="$(dirname "$0")/screenshots/$1" "$2" 2>/dev/null
