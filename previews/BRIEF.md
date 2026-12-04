# cutroom design previews: shared brief

cutroom is a local Mac app that turns a raw talking-head take (retakes, ums, pauses) into a cut 9:16 reel: word-level transcript, auto cuts, captions, b-roll, music, a cover, plus a chat where you leave notes for the editor and it re-renders.

The user has rejected three generic passes. They want it to look like **Adobe Premiere Pro**. The reference is `/Users/john.sang/dev/projects/cutroom/web/design-refs/premiere-user.png`, a screenshot of their actual Premiere. Study it closely, zoom into regions, and measure:
- panel tab rows ("Transcript  Captions  Graphics" with an underline on the active tab, a hamburger icon)
- the program monitor with a blue timecode at bottom left, Fit and Full dropdowns, a ruler-tick scrub and a transport row of icons
- the timeline with its track header column (lock, V1/V2/A2 target boxes, eye, M S, mic), timecode ruler, playhead and clip blocks with an fx badge
- the tool column (selection, ripple, razor, ...)
- a properties panel on the right
- the import/edit/export workspace switcher at top

Premiere is dense, flat, dark gray, hairline-divided, with small but readable text. The user also liked relaxed, chill blue tones for clips, so clips are calm blues instead of Premiere's purple and olive.

Copy: proper grammar, sentence case ("Notes for your editor", "Export", "Drop your raw take here"). The product name "cutroom" is lowercase. No exclamation marks, no emoji, no hype.

## What to build (static HTML, no build step, no JS framework; a little vanilla JS for tab switching and hover is fine)

Two files per direction, in your own folder `previews/<direction>/`:

1. `editor.html` at 1440x900: the main editing screen. Must contain:
   - **Top:** app bar with the workspace switcher (Home, Edit, Captions, Audio, Export), the project name "day 41 of solving leetcode", and an Export button.
   - **Left panel**, with tabs Transcript | Captions | B-roll | Music. Transcript is active and shows real-looking text:
     - Words cut as retakes are struck through in muted red, words cut as fillers ("um", "uh") the same.
     - The kept take after a retake carries a soft green tint and a tiny "best take" tag.
     - One or two b-roll keywords sit in a quiet amber underline.
     - Short timestamps in the margin.
     Sample text: "okay so um here's how i here's exactly how i edit every reel with ai. i used to spend like three hours uh i used to spend three hours on a single sixty second video. now i just drop the raw take in and it listens, picks my best takes, and adds captions and music."
   - **Program monitor (center):** a 9:16 frame showing `../frame.jpg` with object-fit cover, and a burned-in caption "EDIT EVERY REEL" (bold white, black stroke, lower third). Timecode 00:00:04:06 / 00:00:55:16, ruler scrub and transport icons.
   - **Right panel:** Properties (selected clip: Clip 3, in/out, punch-in zoom 112%, opacity). Below it or as a tab, "Notes for your editor": a short exchange ("Music is too loud at the start" / "Dropped the music to 8% for the first 6 seconds and kept the duck on. Re-rendered as v3.") and a composer.
   - **Bottom timeline:**
     - Sequence tab and a blue timecode.
     - Tracks V2 B-roll, V1 Video, C1 Captions, A1 Voice, A2 Music.
     - Header controls like Premiere's.
     - About 12 video clips with small zoom badges and filmstrip-ish thumbnails using `../frame.jpg` at low opacity or a tinted fill.
     - Caption word chips, two b-roll clips, a voice waveform, and a music bar with a soft waveform.
   - Line icons only, inline SVG (lucide style, 1.5 stroke).
2. `home.html` at 1440x900: the start screen shown before a project is open, modeled on Premiere's Home screen:
   - a left column with New project and Open project buttons and Home, Learn and Settings links
   - a large "Drop your raw take here" import area
   - a "Recent" list or table with thumbnails using `../frame.jpg`, `../thumb2.jpg` and `../thumb3.jpg`, plus name, duration, modified date and status
   - keep it calm and premium, and consistent with editor.html

Fonts: no network fonts at runtime. Use the system stack (`-apple-system, "SF Pro Text", "Helvetica Neue"`) or a local font only. Use `font-variant-numeric: tabular-nums` for numbers, and monospace only for timecodes if the direction wants it.

## Process

Render both files with headless Chrome:

    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu --hide-scrollbars --virtual-time-budget=3000 --window-size=1440,900 --screenshot=<out.png> file://<path>

Look at each screenshot and compare it side by side against premiere-user.png. Be harsh. List what looks amateur (uneven spacing, boxes in boxes, too many borders, text too small or too big, muddy contrast, anything that looks like a generic AI dashboard) and fix it. Do at least 3 rounds.

Save the finals as `previews/<direction>/editor.png` and `home.png`. Never open a visible browser window, never commit, and touch nothing outside your own folder.

Report: one paragraph on the direction and the 3 biggest fixes you made.
