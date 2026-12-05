#!/bin/sh
# builds hooks.mp4: 3 different hook attempts of the same idea (1.5s pauses between), then a short body and cta,
# over previews/frame.jpg as 1080x1920. cutroom should find 3 hook variants and render one file per hook.
set -e
cd "$(dirname "$0")"
i=0; parts=""
line() { i=$((i+1)); say -r 175 -o k$i.aiff "$1"; ffmpeg -v error -y -i k$i.aiff -ar 48000 -ac 1 k$i.wav; parts="$parts k$i.wav"; }
gap() { i=$((i+1)); ffmpeg -v error -y -f lavfi -i anullsrc=r=48000:cl=mono -t "$1" k$i.wav; parts="$parts k$i.wav"; }
line "Most creators lose their viewers in the first three seconds."; gap 1.5
line "Your first three seconds decide if anyone watches the rest."; gap 1.5
line "Nobody watches past second three unless you do this one thing."; gap 1.5
line "Open with the payoff, not the setup."; gap 0.4
line "Show the result in the first frame, then explain how you got there."; gap 0.4
line "The viewer stays because they already want the ending."; gap 0.4
line "Follow for the full hook template."; gap 0.5
n=$(echo $parts | wc -w | tr -d ' ')
inputs=""; for p in $parts; do inputs="$inputs -i $p"; done
ffmpeg -v error -y $inputs -filter_complex "concat=n=$n:v=0:a=1" hooks.wav
d=$(ffprobe -v error -show_entries format=duration -of csv=p=0 hooks.wav)
ffmpeg -v error -y -loop 1 -framerate 30 -i ../../previews/frame.jpg -i hooks.wav -t "$d" \
  -vf "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,format=yuv420p" -c:v libx264 -tune stillimage -c:a aac hooks.mp4
rm -f k*.aiff k[0-9]*.wav hooks.wav
echo "hooks.mp4 duration $d"
