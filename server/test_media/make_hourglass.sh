#!/bin/sh
# builds hourglass.mp4: a ~70s take (hook, body, rehook around 30s, body, cta) over previews/frame.jpg as 1080x1920
set -e
cd "$(dirname "$0")"
i=0; parts=""
line() { i=$((i+1)); say -r 175 -o h$i.aiff "$1"; ffmpeg -v error -y -i h$i.aiff -ar 48000 -ac 1 h$i.wav; parts="$parts h$i.wav"; }
gap() { i=$((i+1)); ffmpeg -v error -y -f lavfi -i anullsrc=r=48000:cl=mono -t "$1" h$i.wav; parts="$parts h$i.wav"; }
line "Every viewer gives you about twenty five seconds of attention, and most creators waste all of it."; gap 0.5
line "This is called the hourglass effect."; gap 0.5
line "When someone starts your reel, the sand starts falling."; gap 0.4
line "Each second they spend watching drains a little more of their patience."; gap 0.4
line "If nothing new grabs them before the top of the glass is empty, they scroll away."; gap 0.4
line "That is why your first hook matters so much, it buys you the first twenty five seconds."; gap 0.4
line "Most people stop there and hope the rest of the video carries itself."; gap 0.6
line "But here's the thing, the fix is not a better hook, it's a second hook."; gap 0.5
line "A rehook is one sentence that moves from the first interesting thing to the next one."; gap 0.4
line "It flips the hourglass over and gives you another twenty five seconds."; gap 0.4
line "The tactical method of writing rehooks is simple."; gap 0.4
line "Find the next most interesting point in your script, and tease it before you explain it."; gap 0.4
line "Use a contrast word up front, so the viewer feels the story turn."; gap 0.4
line "Keep it to one sentence that you can say in under four seconds."; gap 0.6
line "Follow for part two, and comment hourglass if you want my rehook template."; gap 0.5
n=$(echo $parts | wc -w | tr -d ' ')
inputs=""; for p in $parts; do inputs="$inputs -i $p"; done
ffmpeg -v error -y $inputs -filter_complex "concat=n=$n:v=0:a=1" hourglass.wav
d=$(ffprobe -v error -show_entries format=duration -of csv=p=0 hourglass.wav)
ffmpeg -v error -y -loop 1 -framerate 30 -i ../../previews/frame.jpg -i hourglass.wav -t "$d" \
  -vf "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,format=yuv420p" -c:v libx264 -tune stillimage -c:a aac hourglass.mp4
rm -f h*.aiff h[0-9]*.wav hourglass.wav
echo "hourglass.mp4 duration $d"
