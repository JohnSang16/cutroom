# cutroom v3 UI: Premiere-style pages (2026-12-05)

John's ask: make cutroom as straightforward and native as Premiere Pro. References in `docs/refs/premiere-*.png`. Keep cutroom's look (web/DESIGN.md: dark, sentence case, lucide at 1.5, no slop), copy Premiere's structure.

## Top bar
- Left: Home icon, then **Import**, **Edit**, **Export** as text tabs. Each is its own page (route or state), the active one underlined. Home is the project list.
- Center: project name plus "Edited" / "Saved" / render status.
- Right: icon buttons, Premiere order: workspace/layout menu (existing hide/swap/reset toggles move into this menu), share/export shortcut, undo/redo, notes (Claude chat) toggle, audio meter/volume, and **fullscreen**.
- Fullscreen button (and Cmd+Shift+F): the program video only, edge to edge, black around it (`docs/refs/premiere-fullscreen.png`). Space plays/pauses there, Esc leaves. Use the element fullscreen API (enabled in desktop.py), falling back to a fixed overlay.
- ` maximizes the focused panel inside the window (`premiere-panel-max.png`), already in `web/src/panels.ts`.

## Import page (`premiere-import.png`)
- Left sidebar: Favorites (pinned folders), Local (Home, Desktop, Documents, Downloads, Movies, Pictures), Cloud (Google Drive and OneDrive under ~/Library/CloudStorage if present).
- Center: breadcrumb path, star to favorite, thumbnail size slider, grid/list toggle, search. Grid of video files: thumbnail, name, type and duration. Click to select, shift/cmd for many, double-click imports.
- Right "Import settings": new project name, which sequence it goes into, auto transcription language, the auto edit options (cut retakes and fillers, hook variants, captions on, clean voice, music mood) collapsed into sections.
- Bottom bar: "Select media to import" hint until something is picked, then Cancel / Import.
- Server: `GET /api/fs/list?path=` (dirs and video/audio files with size, mtime, duration from ffprobe, cached) and `GET /api/fs/thumb?path=` (one jpg frame, cached under data/cache). Restrict to the user's home dir; reject paths outside it. Import reuses the existing create project flow with a local path instead of an upload.

## Edit page (`premiere-edit.png`)
- Left panel tabs: Transcript, Captions, Graphics (titles), Audio (music, sfx, clean voice), Shorts, Study. The existing tools move here.
- Center: Program monitor with Fit/zoom select, timecode, transport (in/out, step, play), resolution select.
- Right: **Properties** for whatever is selected (Premiere's Properties panel):
  - Clip selected: Clip transform: Fill / Fit, Position X Y, Scale (linked), Rotation, Opacity; Layout (full/split); Speed. Audio: volume, clean voice.
  - Caption or title selected: text, font, size, color, highlight color, position, animation preset.
  - Nothing selected: sequence settings (size, fps, duration).
  - Values are scrubbable numbers (drag left/right, click to type), blue like Premiere.
- Bottom: timeline full width with track headers (V2 titles, V1 video, A1 voice, A2 music, A3 sfx), lock/eye/mute. **No project bin bottom left** (John: not needed).
- Notes (Claude chat) becomes a toggle drawer from the top right, not a permanent panel.

## Export page (`premiere-export.png`)
- Left "Destinations": Media file (on), then Publish group: Instagram Reels, TikTok, YouTube Shorts, plus formats (Feed 4:5, Square, 16:9, 4K, Small, ProRes, Audio) as toggles. These map to the existing v2 export presets.
- Middle "Settings": file name, location (default ~/Movies/cutroom, changeable, saved), preset, format, collapsible Video (frame size, fps, quality, fit crop/blur/face) and Audio sections, captions file (SRT/VTT) checkbox.
- Right "Preview": player of the master with range (entire / in to out), scaling (fit, fill, face), and Source vs Output summary with estimated file size.
- Bottom right: **Export** button, plus the export queue with progress below or as a popover.

## Server side for v3
- Export location: `POST /exports` accepts `dir`; files are copied/written there and `reveal` opens it.
- Clip properties: segments get `x`, `y`, `scale`, `rotation`, `opacity`, `fit: fill|fit` and render.py applies them (scale/rotation/position in the per segment filter chain). Captions/titles get `x`, `y`, `animation`.

## Round 2 features (from docs/oss-review.md round 2), shared contract
- `captions.animation`: `"none" | "pop" | "bounce" | "fade" | "karaoke"` (default `"pop"`), rendered per frame in `server/caption_track.py` (closed-form damped spring for pop/bounce, 200ms fade, active word ~112% for karaoke).
- `titles[].behind: bool`: a giant word drawn behind the speaker (person matte via macOS Vision person segmentation through pyobjc or the swift helper route `face.py` uses). At most one at a time.
- Segment clip transform: `segments[].x`, `y` (px offset from center), `scale` (1.0 = fill), `rotation` (deg), `opacity` (0..1), `fit: "fill" | "fit"`.
- Study v2: `POST /api/study/{sid}/recipe` measures the reference (cut times, punch-ins, sfx hits with role + level under voice, music bpm and level, caption style) and returns `recipe` saved in `data/study/<sid>/recipe.json`. `POST /api/projects/{id}/apply-recipe` body `{"study": sid}` applies it to the EDL as one undo step labelled "recipe".
- SFX catalog: `GET /api/sfx` items gain `role` (whoosh|impact|riser|ui|reward|meme) and `lufs`; placement follows the measured rules (levels under voice: ui 14 dB, whoosh 12, impact 8, meme 3; land one frame after the picture event; 0.4 to 0.9 audible hits per 10s; rotate variants).
- Import: `GET /api/fs/list?path=`, `GET /api/fs/thumb?path=`, `GET /api/fs/places` (sidebar roots), `POST /api/projects` accepts `{"path": "<local file>"}`; all paths must be inside the home dir.
- Export: `POST /exports` accepts `dir` (default `~/Movies/cutroom`).
