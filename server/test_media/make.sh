#!/bin/sh
# builds raw.mp4: spoken lines with a retake, an "um" and long pauses over a 16:9 test pattern
set -e
cd "$(dirname "$0")"
i=0; parts=""
line() { i=$((i+1)); say -r 170 -o p$i.aiff "$1"; ffmpeg -v error -y -i p$i.aiff -ar 48000 -ac 1 p$i.wav; parts="$parts p$i.wav"; }
gap() { i=$((i+1)); ffmpeg -v error -y -f lavfi -i anullsrc=r=48000:cl=mono -t "$1" p$i.wav; parts="$parts p$i.wav"; }
line "Here's exactly how I edit every reel with AI."; gap 1.5
line "The first thing I do is drop my raw take."; gap 1.0
line "The first thing I do is drop my raw take into cutroom."; gap 0.6
line "um"; gap 0.6
line "Then it cuts out the silence and the mistakes."; gap 2.0
line "And that is the whole trick."; gap 0.5
n=$(echo $parts | wc -w | tr -d ' ')
inputs=""; for p in $parts; do inputs="$inputs -i $p"; done
ffmpeg -v error -y $inputs -filter_complex "concat=n=$n:v=0:a=1" voice.wav
d=$(ffprobe -v error -show_entries format=duration -of csv=p=0 voice.wav)
ffmpeg -v error -y -f lavfi -i testsrc2=s=1920x1080:r=30 -i voice.wav -t "$d" -c:v libx264 -pix_fmt yuv420p -c:a aac raw.mp4
ffmpeg -v error -y -f lavfi -i "sine=f=330:d=30" -f lavfi -i "sine=f=495:d=30" -filter_complex amix=inputs=2 -c:a libmp3lame tone.mp3
ffmpeg -v error -y -f lavfi -i color=c=orange:s=800x800 -frames:v 1 take.png
ffmpeg -v error -y -f lavfi -i testsrc=s=1280x720:r=30 -t 4 -c:v libx264 -pix_fmt yuv420p mistakes.mp4
rm -f p*.aiff p*.wav
echo "raw.mp4 duration $d"
