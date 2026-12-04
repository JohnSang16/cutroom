# cutroom design

- **product**: a local editor that turns a raw talking-head take into a cut 9:16 reel and lets you fix it by clicking words or leaving notes
- **character**: calm, exact, a little cool
- **world**: an editing bay at night, monitors, blue light from a program monitor
- **moments**: the program monitor (the video itself) and the timeline clips. the color lives there, the chrome stays quiet
- **signature**: word chips. a transcript word and its caption chip on the c1 track are the same object, so text and time read as one thing

## system

- neutrals (ink ramp): deepest `#07080d`, page `#0b0d14`, panel `#11141c`, raised `#1a1e28`, hairline = text at 8%
- text: `#eef0f5` primary, `#a3a9b8` secondary, `#7a8296` muted
- one accent, sky blue `#6ea8ff`: playhead, timecode, selection, primary button, focused word. dark text `#07080d` on it
- semantic: cut `#e5484d` (struck, reduced opacity), best take `#4cc38a` (soft tint), keyword amber `#c9a35a` (quiet underline)
- clips: video `#2f4a63` / edge `#4d6f8f`, b-roll `#2b5257`, caption chips `#2a3550`, voice `#2c4157`, music `#33364d`. 4px radius, lighter top edge
- type: geist for ui, geist mono for timecodes, counts and meta, tabular nums. all ui text lowercase. labels, tabs, buttons 600, project title and big figures 700, body 400 to 500
- spacing on a 4px grid. panel padding 12 to 16, panel headers 36px with a hairline. radii: panels 10, controls 6 to 8, clips 4
- motion: one curve `cubic-bezier(0.22, 1, 0.36, 1)`, 120 to 180ms for feedback, nothing loops unless it is live

process: unslop by Damir Sokolovsky (@heydamir), CC BY 4.0, see `design-refs/unslop/`
