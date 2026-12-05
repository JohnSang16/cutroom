# text animations from the sfx reference reels

Measured frame by frame from the source reels (yt-dlp, 1080x1920, 30 fps), so every time below is quantized to
33 ms. Positions are in source pixels on a 1080x1920 frame. Frame grabs are in `docs/refs/text-anim-*.png`.
Sounds are in `data/sfx/` (cut from the same reels, see `data/sfx/SOURCES.md`); "sound at" is relative to the
animation's first visible frame (t = 0).

## reel 4: "Use this text animation with this sound" (https://www.instagram.com/p/DgVBBqZBRov/)

The creator shows CapCut's text animation tile ("ABC123" + preset name) next to the CapCut sound it is paired with,
then plays the word "Text" with both. All four share one layout:

- word "Text", white `#FFFFFF`, heavy grotesque sans (Helvetica Neue Bold / SF Pro Display Bold look), no stroke,
  no shadow.
- cap height 174 px (the T is 174 px tall, about a 240 px font size). Final ink box x 330 to 748 (418 px wide),
  y 366 to 540, so centered on x 540, y 453.
- the animation plays on a static talking head shot, then holds about 0.3 s and hard cuts away.

### 1. Random Typewriter (CapCut "Rand...iter") + `ui/apple-phone-typing.wav`

Ref: `docs/refs/text-anim-random-typewriter.png` (2.10 to 2.77 s).

Per letter, left to right. Each slot cycles random glyphs before it locks to the real letter. Glyphs sit at the
final letter positions (left aligned at the slot's final x, no motion, no scale, no blur), and the content only
changes every 2 frames (66 ms), so it reads as a 15 fps tick.

| slot | random glyphs seen (opacity) | locks to | starts | locks at |
|---|---|---|---|---|
| 1 | `I` (0.45), `E` (0.65), `R` (1.0) | T | 0 ms | 166 ms |
| 2 | `m` (0.35 to 0.6), `b` (0.9), `s` (1.0) | e | 166 ms | 333 ms |
| 3 | `n` (0.6), `d` (0.75), `y` (1.0) | x | 333 ms | 500 ms |
| 4 | `d` (0.35), `x` (0.65) | t | 500 ms | 633 ms |

Implement: `per_letter = 166 ms` (the last slot a bit shorter is fine). Inside a slot, step every 66 ms through
2 to 3 random glyphs (random A to Z, a to z) with opacity ramping 0.4, 0.7, 1.0, then draw the real letter at 1.0.
The next slot starts on the frame the previous one locks. Earlier letters stay locked. Total ~0.65 s for 4 letters.

Sound: `ui/apple-phone-typing.wav` (0.69 s, 9 clicks, ~65 ms apart) at t = -30 ms. Its first loud click
(0.06 s into the file) lands on the first glyph and then roughly one click per glyph swap. For a longer word,
loop it or use one `ui/key-*.wav` per glyph swap instead.

### 2. Squeeze (CapCut "Squeeze") + `ui/grip.wav`

Ref: `docs/refs/text-anim-squeeze.png` (5.27 to 5.93 s).

Whole word, letters stay full size (cap height 174 px all the way through, no vertical move, no blur). Only the
letter spacing animates: the word starts very wide tracked and squeezes in, centered on x 540 the whole time.

- opacity: 0 to 1 over the first 2 frames (66 ms), linear.
- tracking: extra space per letter gap starts at ~125 px (0.72 x cap height, total word width 1.9x the final
  width: 710 px at the first full frame vs 418 px final) and eases to 0.
- easing: fit to the measured widths is ease out cubic, `extra = 125 * (1 - u)^2.8`, `u = t / 820 ms`
  (t = 0 one frame before the first visible frame). Visually settled by ~660 ms.

Measured word width (px) per frame from the first fully opaque frame: 710, 675, 643, 613, 587, 562, 539, 521,
503, 488, 474, 471, 453, 444, 438, 432, 427, 424, 421, 418.

Sound: `ui/grip.wav` (0.61 s, a dry rubbery grip/creak texture, CapCut "[Raw recording] The grip o...") at
t = +85 ms. It runs through the squeeze and ends as the tracking settles (~0.7 s). In the reel the sound's quiet
start began ~0.1 s before the text; that lead-in was trimmed off the file.

### 3. Stretch In (CapCut "Stretch In") + `ui/monitor-character-display.wav`

Ref: `docs/refs/text-anim-stretch-in.png` (8.30 to 8.87 s).

Per letter, left to right, staggered 100 ms (3 frames; the first gap is 2 frames). Each letter appears at full
opacity already stretched very wide and slightly squashed, and snaps to normal:

- scaleX: 3.5 to 1.0, anchored on the glyph's left origin (about 0.11 x cap height left of the ink, i.e. the
  left side bearing), so the letter grows out to the right over the following letters.
- scaleY: 0.72 to 1.0, anchored on the vertical center of the cap height (y 453).
- easing: exponential ease out. Measured scaleX for the T per frame: 3.4, 2.34, 1.74, 1.40, 1.23, 1.13, 1.06,
  1.04, 1.03, 1.01, i.e. `(s - 1)` falls by ~0.56 per 33 ms frame. Use easeOutExpo `1 - 2^(-10u)` over 400 ms.
  scaleY measured 0.84, 0.91, 0.94, 0.98 on frames 1 to 4, same curve.
- no opacity fade, no blur, no position change besides the anchors.
- letter starts: T 0, e +67 ms, x +167 ms, t +267 ms; everything is settled at ~600 ms.
- after it settles, single letters drop out for 1 to 2 frames to ~0.3 to 0.4 opacity (T at ~270 ms, x at
  ~470 ms, t at ~570 ms) like a monitor flicker. Treat this as part of the look (it matches the sound's beeps).

Sound: `ui/monitor-character-display.wav` (0.64 s, 6 short digital beeps ~100 ms apart, gated between beeps) at
t = -40 ms. Beeps 1 to 4 (0.05, 0.145, 0.245, 0.345 s into the file) land on the four letter starts within a
frame; beeps 5 and 6 land on the drop out flickers. Rule: one beep per letter appearing.

### 4. Flicker (CapCut "Flicker") + `transition/glitch-3.wav`

Ref: `docs/refs/text-anim-flicker.png` (11.93 to 13.33 s). This is the per letter fade in where "Text" builds up
letter by letter in gray first.

Per letter opacity only (no scale, no position, no blur), letters at final positions. Each letter jumps between
random opacity plateaus independently, with an upward trend, so the word fades in unevenly over ~1.4 s.
Changes take 2 to 3 frames (ramped, not hard steps) and each plateau holds 3 to 6 frames (100 to 200 ms).

Measured opacity per letter (every 2nd frame, t from the first visible frame):

| t ms | T | e | x | t |
|---|---|---|---|---|
| 0 | 0.02 | 0.05 | 0.00 | 0.04 |
| 66 | 0.07 | 0.18 | 0.03 | 0.15 |
| 133 | 0.11 | 0.29 | 0.05 | 0.24 |
| 200 | 0.09 | 0.30 | 0.05 | 0.26 |
| 266 | 0.07 | 0.31 | 0.06 | 0.27 |
| 333 | 0.11 | 0.31 | 0.22 | 0.15 |
| 400 | 0.14 | 0.31 | 0.32 | 0.08 |
| 466 | 0.35 | 0.30 | 0.34 | 0.08 |
| 533 | 0.45 | 0.30 | 0.34 | 0.08 |
| 600 | 0.56 | 0.35 | 0.28 | 0.21 |
| 666 | 0.60 | 0.34 | 0.25 | 0.26 |
| 733 | 0.59 | 0.29 | 0.25 | 0.26 |
| 800 | 0.60 | 0.28 | 0.55 | 0.40 |
| 866 | 0.67 | 0.50 | 0.58 | 0.35 |
| 933 | 0.75 | 0.80 | 0.54 | 0.25 |
| 1000 | 0.62 | 0.44 | 0.72 | 0.63 |
| 1066 | 0.56 | 0.43 | 0.60 | 0.72 |
| 1133 | 0.54 | 0.50 | 0.47 | 0.80 |
| 1200 | 0.96 | 0.67 | 0.80 | 0.89 |
| 1266 | 0.96 | 0.83 | 0.79 | 0.81 |
| 1333 | 0.95 | 0.95 | 0.80 | 0.80 |
| 1400 | 1.00 | 1.00 | 1.00 | 1.00 |

Implement with a seeded random walk: every 100 to 200 ms (random per letter) pick a new target
`clamp(envelope(t) + uniform(-0.3, 0.1), 0, 1)` where `envelope(t) = t / 1400 ms`, ease to it over 66 ms, and
force 1.0 at the end. Letters must not move in sync.

Sound: `transition/glitch-3.wav` (1.45 s, stuttered digital glitch, CapCut "Glitch sound that matches...") at
t = 0, it plays for the whole flicker. Same CapCut sound as reel 1's "Glitch sound that..." (`transition/glitch-2.wav`,
the 0.75 s short version).

## text animations in reels 1 to 3

### reel 1, "My most used sound effects" (https://www.instagram.com/p/DUrV2mgDeIc/)

- title "My most used / sound effects": white heavy sans, 2 lines, centered at the top (y ~ 300 to 370), static
  for the whole reel, no animation.
- the sfx are shown as a screen recorded editor timeline: a row of rounded navy `#2B3A6B` clip cards with a white
  label top left and a blue waveform with red peak tips, scrolling left at a constant 400 px/s past a fixed thin white
  playhead at x 410. Each sound plays when its card's left edge crosses the playhead (card width = sound length).
  No easing. Not a text animation, but cheap to fake: draw cards on a strip and translate it linearly.

### reel 2, "5 sound effects I use every day" (https://www.instagram.com/p/DbfgOBztZQR/)

Refs: `docs/refs/text-anim-reel2-intro.png`, `docs/refs/text-anim-reel2-demo-title.png`.

- intro (0 to 1.6 s): words appear one at a time on the spoken word with a hard cut in (no fade): "5", "Sound",
  "Sound Effects", "i use", "every", "single", "day". Accent letters are colored (orange "ts", pink "i use",
  red "day"). When a new line starts, the previous line stays behind it at ~30% opacity and blurred. Green waveform
  cards fly around in 3D (perspective tilted, drifting), on a blurred, vignetted shot.
- talking captions: one word at a time, white bold, small (cap height ~25 px), centered on the chest at y ~ 1000,
  hard cut per word, no animation.
- section numbers: a yellow `#FFE500` filled circle with a black number, placed on the mic, hard cut.
- sfx demo card (the "titles over a darkened blurred background with a waveform card" look): the speaker shot is
  heavily Gaussian blurred and darkened to ~20% brightness. A centered title, white bold (cap height ~45 px) with a
  soft dark glow, builds word by word on the spoken word ("The" then "The Riser", hard cut). Below it a mint green
  `#2ED39A` rounded waveform card (~440x270 px) with a darker green waveform; a thin blue vertical playhead sweeps
  left to right across the card while the sound plays alone. Cut back to the speaker the moment the sound ends.
- explain beats: the same green waveform shown over the speaker, with a yellow rectangle highlighting the part
  being talked about (16 to 18 s: first the start of the riser, then its end). Colors and sizes in this section are
  eyeballed from frames, not measured.

### reel 3 (https://www.instagram.com/p/DeFmzHUutIm/)

Ref: `docs/refs/text-anim-reel3-caption.png`.

- top left: "Use" (white bold) above a gold outlined dark card with the sound name and a gold waveform
  ("Woosh", "Pop" + "Click", "Riser", "Camera Shutter", "Magic Reveal"). Cards hard cut, no animation.
- bottom caption, two lines: small white lowercase lead word ("for", "add", "to") then a big uppercase extra bold
  keyword in warm cream white with a soft warm glow ("ZOOMS", "POP-UPS", "SUSPENSE", "TRANSITIONS", "REVEALS").
  Both lines reveal per letter left to right, staggered 1 frame (33 ms) per letter; each letter fades in over
  ~100 ms from 0 opacity, gray and slightly blurred to sharp white (blur ~6 px to 0, ease out), no scale or move.
  The keyword starts ~2 frames after the lead word. Holds until the next tip, then hard cut.
