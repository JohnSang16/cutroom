# cutroom: api contract

local ai reel editor. drop a raw take (retakes, ums, pauses), get a cut 9:16 reel with captions, music, zooms, b-roll and a cover. chat to nitpick, it re-renders.

stack: python 3 + fastapi backend in `server/` (uv venv at `server/.venv`, run `uv run uvicorn app:app --port 8787` from `server/`). react + vite + ts frontend in `web/`, dev server proxies `/api` and `/media` to `http://localhost:8787`. fastapi also serves `web/dist` at `/` when built. the desktop window (`server/desktop.py`, pywebview) turns on `ALLOW_DOWNLOADS` so `<a download>` saves files.

everything lives inside this repo. data dir: `data/` (gitignored).

```
data/
  projects/<id>/raw.<ext>       uploaded take, or a symlink to the imported local file (cloud files are copied)
  projects/<id>/project.json    full state (shape below)
  projects/<id>/words.json      whisper word timestamps
  projects/<id>/out.mp4         latest render
  projects/<id>/cover.jpg + cover.key   cover is remade only when (source, frame time, title) changes
  projects/<id>/exports/<file>          export deliverables
  projects/<id>/sequences/<sid>.json/.mp4   inactive sequences: EDL snapshot + its last render
  projects/<id>/history.json            undo/redo stacks for the active sequence
  music/<slug>.mp3 + music/library.json
  sfx/<category>/<name>.wav     sound effects (categories: transition, suspense, popup, ui, meme, reward, money, wake)
  study/<sid>/recipe.json       measured edit of a studied reel (POST /api/study/{sid}/recipe)
  study/<sid>/blueprint.json    how a reference is edited: format, intent, rules, shots, text look, captions, audio, mood
  browser/                      private Chrome profile with the saved Instagram and TikTok logins (0700, never leaves the Mac)
  projects/<id>/joinedN.mp4 + parts/   a remix's clips joined into one source file, and the cached converted clips
  cache/fs/                     import browser: probe.json (durations by path, size, mtime) and thumbs/
  cache/mattes/                 person mattes per segment for behind titles (ffv1 gray .mkv)
  cache/sfx_catalog.json        per sfx file role, lufs, peak, dur, by (file, size, mtime)
  cache/lufs.json               integrated loudness of takes and music sections
  broll/<anything>              user drops files here
```

## project.json (the edl, single source of truth)

```json
{
  "id": "a1b2c3",
  "name": "day 1 hook test",
  "created": "2026-12-04T10:00:00Z",
  "status": "idle | processing | rendering | ready | error",
  "error": null,
  "steps": [
    {"key": "copy", "label": "copying your video", "state": "done|active|todo"},
    {"key": "listen", "label": "listening to your video"},
    {"key": "takes", "label": "picking your best takes"},
    {"key": "structure", "label": "reading your structure"},
    {"key": "captions", "label": "adding subtitles"},
    {"key": "music", "label": "adding music"},
    {"key": "broll", "label": "adding pictures"},
    {"key": "cover", "label": "making your cover"},
    {"key": "render", "label": "putting it all together"}
  ],
  "source": {"file": "raw.mov", "duration": 132.4, "width": 1080, "height": 1920, "fps": 30},
  "words": [{"i": 0, "w": "this", "s": 0.75, "e": 0.91, "kept": true, "reason": null}],
  "segments": [{"s": 0.70, "e": 4.10, "zoom": 1.0, "layout": "split", "title": "The Hourglass Effect",
                "x": 0, "y": 0, "scale": 1.0, "rotation": 0, "opacity": 1.0, "fit": "fill"}],
  "titles": [{"at": 24.0, "dur": 3.0, "text": "The Tactical Method Of Writing Rehooks", "x": 0, "y": 0, "animation": "none", "behind": false}],
  "script_slug": "the-hourglass-effect",
  "structure": {
    "source": "claude | heuristic",
    "sections": [{"kind": "hook|body|rehook|cta", "s": 0.0, "e": 4.8, "text": "...", "headline": "25 Seconds Of Attention", "i0": 0, "i1": 17}],
    "clock": [{"at": 0, "since_hook": 0.0}],
    "gaps": [{"s": 25.1, "e": 55.2, "seconds": 30.0}],
    "suggestions": [{"at": 47.6, "kind": "rehook|hook|cta", "text": "line to record or insert", "why": "..."}],
    "score": {"hook": 6, "retention": 6, "notes": "..."},
    "missing_beats": [{"kind": "rehook", "line": "planned line that was never said"}]
  },
  "captions": {"enabled": true, "max_words": 3, "style": "bold", "position": 0.68, "active_word": true, "highlight": "#ffd400",
               "animation": "pop", "x": 0, "y": 0},
  "audio": {"clean_voice": "off | light | normal | strong"},
  "music": {"track": "graze-the-roof", "volume": 0.25, "duck": true, "start": 0, "reference": null},
  "import_settings": {"cut": true, "hooks": true, "captions": true, "language": "en", "mood": "hype"},
  "recipe": {"study": "ffff0001", "applied": "iso"},
  "edit_type": {"type": "story | explainer | rebuttal | build | receipts", "source": "claude | heuristic | user"},
  "sfx": [{"at": 4.2, "name": "whoosh", "gain_db": -14}, {"at": 0.47, "name": "apple-phone-typing", "gain_db": -4, "pair": true}],
  "broll": [{"file": "lifestyle/deadlift.mov", "at": 12.3, "dur": 2.5}],
  "hook": "here's exactly how i edit every reel with ai.",
  "cover": {"title": "how i edit reels with ai", "at": 1.2},
  "render": {"url": "/media/a1b2c3/out.mp4?v=3", "version": 3, "seconds": 41.2, "faces": [[0.0, [0.5, 0.42, 0.3, 0.2]], [3.1, null]]},
  "shorts": [{"start": 12.4, "end": 48.0, "i0": 40, "i1": 151, "title": "why retakes win", "hook": "...", "why": "...", "score": 8}],
  "render_progress": null,
  "exports": [{"id": "e1a2b3", "preset": "feed", "label": "Feed post 4:5", "status": "queued|running|done|error|cancelled",
               "progress": 0.0, "url": "/media/a1b2c3/exports/how-i-edit-reels-feed-v3.mp4", "file": "how-i-edit-reels-feed-v3.mp4",
               "path": "/Users/me/Movies/cutroom/how-i-edit-reels-feed-v3.mp4",
               "size_bytes": 0, "seconds": 0.0, "error": null, "created": "iso", "version": 3,
               "settings": {"fit": "blur", "quality": "balanced", "fps": 30, "range": null, "w": 1080, "h": 1350, "codec": "h264", "dir": "/Users/me/Movies/cutroom", "name": null,
                            "sequence": {"id": "s1", "name": "Sequence 01"}}}],
  "sequences": [{"id": "s1", "name": "Sequence 01", "created": "iso", "updated": "iso"}],
  "active_sequence": "s1",
  "can_undo": false, "can_redo": false, "undo_label": null,
  "notes": [{"id": "n1", "at": 4.2, "track": "video|broll|captions|voice|music|sfx|cover", "text": "punch in harder here",
             "status": "open|done", "reply": "", "version": null}],
  "variants": [{"id": "v1", "label": "Most creators lose their viewers...", "text": "full hook line", "hook_words": [0, 9],
                "seconds": 2.9, "score": 5, "pattern": "the reason (diagnosis) | null", "note": "one line why",
                "render": {"url": "/media/a1b2c3/variant_v1.mp4?v=1", "version": 1}}],
  "approved_variant": null,
  "chat": [{"role": "user|assistant", "text": "..."}]
}
```

- `segments[]` clip transform (Edit page Properties): `x`, `y` px offset from center, `scale` (1.0 = the layout's normal size, times the punch in `zoom`), `rotation` degrees, `opacity` 0..1 (over black), `fit` `"fill"` (cover, default) or `"fit"` (whole frame, black bars). applied in the per segment filter chain; split segments transform the speaker inside the bottom card. a segment with every field at its default renders exactly as before, and PATCH drops fields set back to their default. not yet followed by `render.faces` / face safe captions (those use zoom only).
- `segments[].speed`: playback speed 0.25..4, default 1 (dropped by PATCH when 1). video `setpts=PTS/speed`, audio an `atempo` chain. a segment lasts `(e - s) / speed` of output time everywhere (`cuts.seg_dur`, `to_out`/`to_src`, `outSegments` in web).
- `cuts.build_segments`: kept words pad 0.06s, sentence ends 0.15s, the last kept word of the take 0.6s (whisper ends land early), never into the next word or past the source.
- segment `zoom` from the cut stage is now always 1.0 (100% = the take fills the frame exactly). punch ins only come from the edit type / auto layout pass or by hand.
- `markers`: `[{at, text}]` in output time, sorted, for the active project (not per sequence). PATCH sends the full list and never re-renders. M or Clip > Add marker drops one at the playhead; drawn on the timeline ruler, listed in the Markers panel.
- `segments[].effects`: per clip effect names in order, any of `blur` (gblur), `vignette`, `sharpen` (unsharp), `bw` (hue=s=0), `warm`, `cool` (colorbalance), `film` (vintage curve, softer color, grain). filters in `render.EFFECTS`, applied after the color correction in the segment's chain. unknown names are ignored, PATCH drops the field when the list ends up empty. Effects panel in the left rail; the mock previews them with css filters.
- `segments[]` color correction (Properties, Color tab): `saturation` 0..2 (default 1, ffmpeg `eq=saturation=`), `temperature` -100..100 (default 0; +100 warm = `colortemperature` 3000 K, -100 cool = 10000 K, linear around 6500 K). applied after the segment's transform chain. defaults render exactly as before, and PATCH drops fields set back to their default.
- import settings `mode`: `"raw"` | `"auto"` (default `"auto"` when missing, the Import page defaults to raw). raw: transcribe only, every word kept, one segment for the whole take at zoom 1.0, no hook variants, headlines, captions (enabled false), music, sfx or b-roll; `edit_type` is detected (heuristic) but not applied. then the plain take renders. existing projects are untouched.
- `captions.drop_fillers`: bool, default false. hides kept filler words (um, uh, er, ah, hmm) from the caption text only; the audio and the cut list are untouched.
- `sequence_settings`: `{w, h, fps, sample_rate}` per sequence (part of the EDL snapshot), default `{1080, 1920, 30, 48000}`, plus the sequence frame `scale` (default 1, multiplies every segment's scale), `x`/`y` (px, added to every segment's x/y) and `punch_ins` (default true; false renders every segment at zoom 1.0 and the PATCH that turns it off sets every stored zoom to 1.0). w/h even, 240..4096; fps one of 24, 25, 29.97, 30, 60; sample_rate 44100 or 48000. the master renders at this frame and rates: the take is face/center cropped to fill it, caption and title positions and the split cards scale with the frame. a frame that is not 9:16 renders every segment full frame and draws behind the speaker titles as headlines. PATCH is one undo step "sequence settings" and re-renders. exports scale/crop from the master as before.
- `captions.animation`: `"none" | "pop" | "bounce" | "fade" | "karaoke" | "typewriter" | "squeeze" | "stretch" | "flicker"`, default `"pop"` (new projects store it, a missing field means pop too). pop/bounce: closed form damped spring on the cue's entry (pop from 0.75, damping 12, stiffness 200, peaks ~1.06; bounce from 0.45, damping 8, stiffness 180, peaks ~1.2). fade: 200 ms. karaoke: the active word drawn 112%, no entry motion. the four letter animations follow `docs/text-animations.md` (typewriter random glyph slots 166 ms per letter, squeeze tracking 125 px to 0 over 820 ms, stretch per letter scaleX 3.5 / scaleY 0.72 to 1 easeOutExpo with the monitor flicker, flicker per letter seeded opacity walk over 1.4 s), sped up to fit 70% of a short cue. only a cue's entry frames are extra PNGs (cached), the rest of the cue reuses its static PNG. `captions.x` / `captions.y`: px nudge added to the automatic placement.
- `titles[]`: `x`/`y` px nudge, `animation` (same values, default `"none"`; karaoke = none; the letter animations draw the title as a plain white 240 px word centered at y 453 like the reference reel, not the red box), `behind: true` draws the title as one giant white uppercase word a third down the frame BEHIND the speaker: a Vision person matte (`VNGeneratePersonSegmentationRequest`, compiled swift helper like face.py) per segment, 15 fps, cached in `data/cache/mattes`, run through the same geometry chain as the video. at most one behind title on screen (PATCH clears `behind` on a later overlapping one). falls back to the normal red headline when the title touches a split segment or segmentation fails / finds nobody (the failure is cached per segment).
- `sfx[].pair`: sounds paired with a letter animated title (`docs/text-animations.md`): typewriter `ui/apple-phone-typing` at -30 ms plus one `ui/key-N` click (rotating key-1..8) per later word of the typed text, squeeze `ui/grip` at +85 ms, stretch `ui/monitor-character-display` at -40 ms (another run every 4 letters), flicker `transition/glitch-3` at 0. they skip the density cap and are re-placed whenever a titles PATCH comes without an `sfx` list. captions with letter animations get no paired sounds (too many).
- `import_settings`: what the Import page asked for (POST /api/projects `settings`), read by the pipeline: `cut: false` keeps retakes and fillers (pauses are still trimmed), `hooks: false` skips hook variants, `captions: false` sets `captions.enabled` false, `clean_voice` goes to `audio.clean_voice`, `mood` (a music mood, "auto" = claude/heuristic) picks the track, `language` (ISO code, "auto" = detect) goes to whisper.
- `recipe`: the last study recipe applied (POST apply-recipe).
- `clips`: a remix's map of the joined source: `[{n, name, path, kind: "video"|"image", part, s, e, w, h, x, y, log?}]`. `part` is its converted copy in `parts/`, used when the original was moved or deleted. `s`/`e` are source seconds in the joined file, `x`/`y`/`w`/`h` where the clip's picture sits on the shared canvas, `log` what claude saw in it. missing on single take projects.
- `refs`: study ids this project is edited like (max 3, first one leads). `remix`: `{intent, gaps}`, what the reel is going for and the shots the reference has that the footage doesn't.
- `segments[].mute` silences a segment, `segments[].why` is the reason for the shot. `titles[].style`: `"box"` (default) | `"outline"` | `"label"` | `"plain"`. `broll[].src`: source seconds, a cutaway to the project's own footage instead of a broll file.
- `edit_type`: the video's format, detected once per full run (the script pass claude call answers `type`; without claude, `server/edit_types.py` classify: first person past tense plus stakes words = story, else the most cue phrases among explainer/rebuttal/build/receipts, none = explainer). its recipe (`edit_types.RECIPES`) replaces the global defaults: caption style/animation/highlight, headlines (`all` or `hook` only), punch in run length and zoom, sfx rate cap and allowed candidates, music mood (picks the track unless import_settings.mood is set) and volume. recuts keep using it. part of the EDL (undo restores it). missing = the old global defaults.
- `exports[].path`: where the finished file was put in `settings.dir` (hard link, copy across volumes), null when there was no dir or the copy failed (the project copy in `exports/` is always made). reveal opens `path` when it exists. delete removes the project copy and the record, never the file in `dir` (that's the user's deliverable).
- `words[].reason`: why a word was cut: `"filler" | "retake" | "false_start" | "silence" | "user" | "outside short"` or null when kept.
- `captions.active_word`: highlight the word being said in `captions.highlight` (a `#rrggbb`, default `#ffd400`). new projects get true, older ones (field missing) false. either way the captions render as one alpha track (`server/caption_track.py`), off just draws no highlight.
- `audio.clean_voice`: highpass, afftdn denoise, compressor and a static de-ess dip (`server/voice.py`) on the voice only, before music and sfx are mixed in. default `"off"` (not yet tuned by ear on a real phone take). PATCH `{"audio": {"clean_voice": "normal"}}`.
- full layout captions move below (or above) the speaker's face when `captions.position` would cover it (`face.caption_safe_y`). split layout frames the speaker with `face.crop_for` (eyes a third down the card). the face is one Apple Vision box per take, median of 5 frames, cached in `<source>.faces.json`, found in the render worker. no face (or no detector) = the old fixed crop and the plain position.
- `render.faces`: per output segment `[out_start, box | null]`, the face box in the rendered 1080x1920 frame (normalized cx, cy, w, h), written by each render. `fit: "face"` exports read it. empty when the take has no face.
- `shorts`: candidates from the last POST /shorts (source seconds, snapped to word edges, non overlapping, 15 to 60s, best 6 at most, in time order). not part of the EDL, shared by all sequences.
- `segments`: source-time ranges kept, in output order. derived from kept words + padding, but stored so zoom per segment survives.
- `broll[].at` is output time, not source time.
- `render.seconds`: how long the last render took.
- `render.version`: unique across sequences (`last_version` keeps the counter), so `?v=` never serves another sequence's cached file.
- `render_progress`: 0..1 during the main render ffmpeg pass (about 2 writes a second), null when idle. hook variants render after the main one is ready, side by side, and don't report progress.
- `exports`: newest first. `progress` 0..1 (about 2/s). `version` = the `render.version` it was made from (stale when older than the current render). `file`/`url` are null until done (and stay null when cancelled or errored). the file name gets `-<id>` when the plain name already exists.
- `sequences`: alternate cuts of the same take. the top-level EDL fields (`words`, `segments`, `titles`, `captions`, `music`, `sfx`, `broll`, `cover`, `hook`, `style_sheet`, `structure`, `approved_variant`) always hold the ACTIVE one. old projects get `Sequence 01` on load.
- `can_undo`/`can_redo`/`undo_label`: every PATCH, chat or notes edit that changes the EDL pushes the previous EDL (cap 50, per sequence, reset on switch). `undo_label` names what undo reverts: `cut words`, `music`, `captions`, `clean voice`, `layout`, `titles`, `sound effects`, `b-roll`, `cover`, `hook`, `style`, `hook pick`, `chat edit`, `notes`, `short`. name-only PATCH isn't a step.
- `notes`: pinned review notes (frame.io style). `at` is OUTPUT time, `track` the timeline row it was pinned on (`cover` = the cover, no lane). PATCH sends the full list and never re-renders. POST `/notes/send` makes ONE claude call for every open note, each with its context (`chat.note_context`: kept words within +-3s, the segment index/layout/zoom/title, the caption cue, sfx within 1.5s, b-roll and titles showing, music state), claude answers `{patch, replies: {note_id: text}}`, the patch is applied, each answered note becomes `done` with its `reply` and `version` = the render it lands in, then one re-render. notes claude didn't answer stay open.
- `variants`: hook variants (the video factory). found after the take cuts by `cuts.hook_candidates`: (a) a retake cluster at the start (earlier takes cut as retake before the first kept line, each is a candidate, plus that line), or (b) 2 to 5 one-sentence lines said back to back with pauses over 1.2s before a longer body, sharing a content word (same idea). `hook_words` = inclusive word index range. all candidates are scored in ONE claude call against `server/hooks.md` + `retention.md` (0..10, closest pattern, one line note), heuristic hook score from structure.py without claude. the main EDL keeps the best (later take wins ties), the other attempts are cut as `retake`. each variant renders once to `variant_<id>.mp4` after the first main render: same render path and settings, only the kept hook range differs (the main hook's file is a copy of out.mp4). their bodies are not re-rendered after later edits. empty when the take has one hook.
- `approved_variant`: null until one is approved. PATCH `{"approved_variant": "v2"}` (or chat: "make variant 2 the main one") swaps that hook into the main EDL (`pipeline.hook_edit`: segment looks carried by source time, output-time sfx/b-roll/titles after the hook shifted by the length change, hook section and its headline follow) and re-renders main. export is gated in the ui until a variant is approved when `variants` is not empty.
- `segments[].layout`: `"full"` (default, talking head fills the frame) or `"split"`: 1080x1920 #0a0a0a dot grid, top card (40,250 1000x790) shows the b-roll active then or else `cover.jpg`, speaker in the bottom card (40,1160 1000x720), both 24px radius with a thin light border, captions centered between the cards. zoom (punch-in) works in both.
- `segments[].title`: optional headline, bold white on a red (#d81f26) box at the top while that segment plays. split segments without a title carry the last title forward (the section headline).
- `titles`: headlines in OUTPUT time independent of segments. while one shows it hides any segment headline under it.
- `music.start`: seconds into the track where the song section starts (default 0). the render seeks the music input there (`-ss` before `-i`, still looped and ducked). PATCH `{"music": {"start": 65}}` or chat ("use the chorus, starting at 1:05").
- `music.reference`: set by each render when the picked track is a reference entry (no file): the track object (`title`, `artist?`, `mood`, `ig_search`). the render mixes no music then; the ui shows a small hint to add it in the Instagram app (or attach a real file via upload or link). null otherwise.
- `sfx`: sound effects in OUTPUT time, `name` from GET /api/sfx, `gain_db` applied to the file (default -14 for hand placed ones). auto placed after layout (whoosh on full/split switches, impact on headline starts, register on money words, a riser hitting on each rehook start, ding/puff from the claude structure pass), then capped: 2s apart, at most 3 per 30s and 0.9 per 10s over the reel, priority impact > riser > register > ding > puff > whoosh. measured rules (docs/oss-review.md round 2): the file's peak lands one frame after its picture event (`at` = event + 1/30 - peak), 2 to 3 variants per sound rotate (`<base>-*` files of the same role that peak at the same relative spot), and `gain_db` puts the hit's loudness (`lufs`) under the speaker's level (95th percentile momentary loudness of the take): ui 14 dB, whoosh 12, reward 12, riser 10, impact 8, meme 3. a words PATCH re-places them. rubric: `server/sfx.md`.
- `script_slug`: the planned script (POST /api/script) this take was recorded from, set by the upload form.
- `structure`: retention analysis in OUTPUT time, written by the structure step. `clock` is per second: seconds since the last hook/rehook. `gaps`: stretches over 25s without a hook or rehook (the video start counts as an anchor). `sections[].i0/i1` are word indexes, so a words PATCH recomputes section times, clock and gaps without claude. `missing_beats` is only filled when `script_slug` is set. rubric: `server/retention.md`.

## endpoints

| method | path | body | returns |
|---|---|---|---|
| GET | /api/projects | | `[{id,name,status,created,render,cover_url}]` |
| POST | /api/projects | multipart `file`, optional `name`, optional `script_slug` (400 if unknown); or JSON `{"path": "<video inside home>", "name"?, "script_slug"?, "settings"?: {cut, hooks, captions, clean_voice, mood, language}}` | project.json (status processing, pipeline auto starts). a local path is read in place (raw.<ext> is a symlink, delete only removes the link); a path under ~/Library/CloudStorage is copied in the background. 403 outside the home dir (symlinks resolved), 400 not a video file |
| GET | /api/fs/places | | `[{label, path, kind: "local"\|"cloud"}]`: Home, Desktop, Documents, Downloads, Movies, Pictures (those that exist), then every ~/Library/CloudStorage entry labelled "Google Drive", "OneDrive", "Dropbox", ... (a second account of a kind gets "(account)") |
| GET | /api/fs/list?path= | | `{path, parent, entries: [{name, path, kind: "dir"\|"video"\|"audio", size, mtime, duration}]}`, dirs first then files, by name, hidden files skipped. path defaults to home; parent null at home. duration from ffprobe, cached by (path, size, mtime); a listing spends at most ~4s on new probes, the rest are null until the next call or a thumb. 403 outside home, 404 not a folder |
| GET | /api/fs/thumb?path= | | image/jpeg, one frame 480 wide at 10% in (max 1s), cached in data/cache/fs/thumbs (records the duration too). 403 outside home, 404 not a video |
| GET | /api/projects/{id} | | project.json |
| DELETE | /api/projects/{id} | | `{ok:true}` |
| GET | /api/projects/{id}/qc | `server/qc.py` on the latest render: `{loudness: qc.loudness(out.mp4) or null before the first render, captions: qc.captions(word cues), version}`. Text > QC tab |
| PATCH | /api/projects/{id} | partial project.json (words kept flags, segments incl. `[{i, zoom?, layout?, title?}]` per index (title "" clears), titles (full list), captions, audio, music, broll, sfx (full list), cover, name, notes (full list, no re-render), approved_variant). remove or move one sfx by sending the edited full `sfx` list | project.json, triggers re-render unless only `name` changed |
| POST | /api/projects/{id}/chat | `{"message": "music too loud there"}` | project.json with new chat turn appended, re-render started |
| POST | /api/projects/{id}/notes/send | | project.json, open notes answered and one re-render started. 400 when no note is open, 502 when claude fails (notes stay open) |
| POST | /api/projects/{id}/render | | project.json (status rendering) |
| POST | /api/projects/{id}/render/cancel | | project.json. drops a queued render and kills the running ffmpeg: status back to `ready` with the old `out.mp4`, or `error` "Render cancelled" if there's none |
| POST | /api/projects/{id}/undo, /redo | | project.json, re-render started. 409 when there's nothing to undo/redo |
| POST | /api/projects/{id}/shorts | | project.json with `shorts` filled. claude reads the active sequence's take (words an earlier short cut as `outside short` count again) and can take a minute. 400 with no transcript, 502 when claude fails |
| POST | /api/projects/{id}/shorts/{i}/sequence | | project.json: duplicates the active sequence into a new one named after the candidate, cuts every word outside its range (`outside short`, an undo step `short`), sets `hook` and `cover.title`, re-renders. 404 for an unknown index, 409 while rendering |
| GET | /api/export/presets | | `[{key, label, w, h, aspect: "9:16"\|"4:5"\|"1:1"\|"16:9"\|null, codec: "h264"\|"hevc"\|"prores"\|"aac", fit: "blur"\|null, ext, est_mbps}]` in display order: reels, tiktok, shorts, feed, square, landscape, uhd (2160x3840 hevc), small (720x1280), master (prores .mov), audio (.m4a). est bytes = est_mbps * 1e6 / 8 * seconds |
| POST | /api/projects/{id}/exports | `{"presets": [key], "fit"?: "crop"\|"blur"\|"face", "quality"?: "high"\|"balanced"\|"small", "fps"?: 24\|25\|30, "range"?: {"s", "e"}, "dir"?: str, "name"?: str}` (range in output seconds, options apply to every preset, fit only to non 9:16. `dir` default `~/Movies/cutroom`, must be inside home. `name` = file name stem, `<name>-<preset>` when several presets are exported, `-<id>` added when the file exists) | project.json with one queued record per preset. 400 on unknown preset/bad range/dir outside home, 409 when there's no render yet or the project is processing |
| DELETE | /api/projects/{id}/exports/{eid} | | project.json. kills it if running, deletes the file and the record |
| POST | /api/projects/{id}/exports/{eid}/cancel | | project.json, record kept with status `cancelled` |
| POST | /api/projects/{id}/exports/{eid}/reveal | | `{ok:true}`, `open -R` on the file in `dir` (else the project copy). 409 if not done |
| GET | /api/projects/{id}/captions.srt, /captions.vtt | | the burned-in caption cues (output time, `captions.max_words`), as an attachment |
| POST | /api/projects/{id}/sequences | `{"name"?, "from"?: sid}` | project.json: duplicates `from` (default active) as "Sequence NN" with its render, makes it active |
| POST | /api/projects/{id}/sequences/{sid}/activate | | project.json. stashes the active one, loads sid; re-renders only if sid has no render file |
| PATCH | /api/projects/{id}/sequences/{sid} | `{"name"}` | project.json |
| DELETE | /api/projects/{id}/sequences/{sid} | | project.json. 400 for the last one; deleting the active one activates the first remaining |
| GET | /api/styles | | `[{name, knobs}]` from styles/*.md |
| POST | /api/script | `{"topic": str, "draft"?: str, "seconds"?: int (default 60, 10..600)}` | `{slug, topic, draft, seconds, source: "claude"\|"template", created, hook_options: [3], outline: [{kind, line}], rehooks: [{at_seconds, line}], cta, notes}`, saved to `data/scripts/<slug>.json` |
| GET | /api/script/rubric | | `server/retention.md` as text/markdown |
| GET | /api/scripts | | saved scripts, newest first |
| GET | /api/music | | `[{slug,title,mood,file,url,artist?,ig_search?,source?}]`: library.json tracks, then `server/music_refs.json` reference entries (`source: "reference"`, no `file`, `url` null) not yet attached |
| GET | /api/music/{slug}/peaks | | `{peaks: [48 ints 0..100], duration}`: mini waveform (peak per bucket of a 2 kHz mono ffmpeg decode, normalized), cached in data/cache/peaks by mtime. 404 for reference entries with no file |
| POST | /api/projects/{id}/auto | `{"steps": [...]}`, any of `cut` (retakes and fillers), `broll`, `captions` (on, with the edit type look), `music` (edit type mood), `punch` (punch ins from the auto layout), `headlines`, `sfx`, `edit_type` (apply the detected recipe), or `["all"]` (every step but edit_type) | project. the steps run in that order as ONE undo step ("auto edit", or the step name when it is one), then re-render. punch/headlines/sfx need the structure pass, run (claude or heuristics) before the project lock. 400 for unknown steps, 409 while processing or rendering |
| POST | /api/music | `{"url": "https://youtube..."}` or multipart `file` + optional `mood`, `title` | track. a title matching a reference entry attaches the mp3 to it |
| GET | /api/sfx | | `[{name,category,file,url,role,lufs,dur,peak}]`. `role`: whoosh\|impact\|riser\|ui\|reward\|meme (meme and ui folders as is, then name words: riser, whoosh/swoosh/flashback, shutter/click/flash/glitch/pop = ui, impact/boom/hit, ding/register/coin = reward, then the folder default). `lufs`: loudest EBU R128 momentary loudness of the file (padded so a short click is measured). `peak`: seconds to its loudest sample. measured at request time, cached by (file, size, mtime) in data/cache, so replaced files are picked up |
| POST | /api/sfx | multipart `file` (wav/mp3/m4a/aac/ogg) + `category` | item |
| POST | /api/projects | JSON `{"paths": [videos and photos inside home, 1 to 60], "refs"?: [study id], "prompt"?, "name"?}` | a remix: project.json, status processing. joins the clips, watches them, edits them like the refs. a failed one resumes with /reprocess |
| POST | /api/projects/{id}/clips | `{"paths": [...], "prompt"?}` | project.json, the clips join the footage and the prompt runs |
| POST | /api/projects/{id}/chat | with `@handle` or an instagram/tiktok link in `message` | sets `refs` (a new link is studied first) and recuts as a job. "always", "never" and "from now on" also go to `cutroom-rules.md` in the vault, which every edit reads. 409 while a job runs |
| PATCH | /api/studies/{sid} | `{"handle": str}` | the study. 400 when the @name is taken or empty |
| GET | /api/accounts | | `{instagram: {since: iso\|null, state: "open"\|error\|null}, tiktok: ...}` |
| POST | /api/accounts/{site} | | same shape. opens a visible login window (5 min), the session is saved |
| POST | /api/study/{sid}/recipe | | the study (GET /api/studies/{sid} shape) plus `recipe`, saved to `data/study/<sid>/recipe.json` (GET /api/studies/{sid} returns it as `recipe` too). measured: `cuts` (scene score > 0.3 plus frame difference jumps, frame/fps rounded down), `punch_ins` `[{at, zoom}]` (a jump where the next frame is a scaled crop of the previous one, 1.05 to 1.5 around 9 centers; <1 = zoom out), `shot_median`, `sfx` `[{at, role, level_db, dur, centroid}]` (high band spectral flux onsets in pauses between whisper words, guarded 80 ms before and 150 ms after each word, that stand 4x over the bed; role from rise before the onset, length, centroid, flatness; level RMS dB vs the voice's 95th percentile), `music` `{bpm, level_db, mood}` (bpm from the autocorrelation of the low band onset envelope, null without a clear pulse; level = median RMS in the pauses vs the voice), `voice_db`, `captions` (null without claude), `source` "measured" or "measured+claude" (claude only reclassifies hit roles, drops music beats, names the caption look and music mood). whisper words are cached in the study dir: ~19s on a 2 min reel the first time, ~2.5s after. 404 unknown study / no video |
| POST | /api/projects/{id}/edit-type | `{"type": "story"\|"explainer"\|"rebuttal"\|"build"\|"receipts"}` | project.json, re-render started. sets `edit_type` (source `user`) and re-applies its recipe: captions look, music track of the recipe mood (kept when the library has none) and volume, segment zooms cleared then auto punch ins, segment headlines, sfx re-placed (hand placed sfx are lost). one undo step labelled `edit type`. 400 unknown type, 409 while processing |
| POST | /api/projects/{id}/apply-recipe | `{"study": sid}` | project.json, re-render started. one undo step labelled `recipe`: segment zooms alternate 1.0 / the median punch in zoom at the reference's punch in rate (all 1.0 when it had none), caption style/max_words/position/animation, music volume from the reference level (0.25 = 21 dB under the voice; a bed under -35 dB is treated as no music, volume untouched) and a library track of its mood, sfx re-placed with its density (clamped to 0.4..0.9 per 10s) and its per role level under the voice. 404 without a recipe, 409 while processing |
| GET | /api/broll | | `[{file,folder,kind:"image|video",url}]` |
| POST | /api/broll | multipart `file`, `folder` | item |
| GET | /media/... | | static files from `data/` (`/media/<id>/out.mp4`, `/media/music/x.mp3`, `/media/broll/...`, `/media/sfx/<category>/<name>.wav`) |

frontend polls GET /api/projects/{id} every 1s while status is processing or rendering (and while an export is queued or running).

sequence create/activate/delete return 409 while status is processing or rendering. 404 for an unknown export or sequence id.

## pipeline

1. copy: save upload, ffprobe metadata.
2. listen: faster-whisper (word_timestamps=True) → words.json.
3. takes: cut fillers (um, uh, like-as-filler is out of scope), silences > 0.35s trimmed to 0.12s, and retakes: when a phrase of 3+ words repeats within ~15s, keep the later take and mark the earlier one `retake`. false starts: a short fragment (≤4 words) followed by a pause and a restart that shares its first word.
3b. structure: claude labels the kept lines (OUTPUT times) as hook/body/rehook/cta against `server/retention.md`, names a headline per section, writes rewrite suggestions and a score, and compares against the linked script if any. without claude (or on failure, or `CUTROOM_CLAUDE=0`): first line = hook, last line = cta if it says follow/comment/save/link/subscribe, lines with but/now/second in the first 3 words or "here's the thing"/"the real reason" = rehook. gaps and clock are always computed from the sections. then auto layout: everything stays `full`; each section start segment gets its headline, b-roll cuts away full screen, and a static run over ~6s gets a 1.12 punch in. `split` is manual only, for a graphic on top.
4. captions: 2 to 3 words per cue from kept words, in the caption style's font, stroke and shadow, drawn with pillow (this ffmpeg build has NO libass and NO drawtext): one png per (cue, active word) state, cached in `data/cache/captrack`, played by the concat demuxer into ONE qtrle alpha band (`server/caption_track.py`), overlaid once with x/y expressions that move it per cue (split vs full, face safe).
5. music: pick a track from the library by mood (import `mood` setting, else claude, else first track; tracks with a file first, then reference list A on ties), volume 0.25, ducked under voice (sidechaincompress threshold 0.05 ratio 4 attack 20 release 400). each render also matches the track's loudness to the voice: the section that plays (music.start for the reel's length) is measured (integrated LUFS, cached), and a gain puts it 16 dB under the take's integrated loudness at volume 0.25 (volume still scales it). measured 2026-12-05 on six library tracks: 20.0 to 21.1 dB under the voice after the duck (before the gain: 7.6 to 21.7 depending on the track's mastering, freedom's quiet intro was 10 dB under its whole file loudness). moods: chill, hype, upbeat, sad, cinematic, funny, inspiring, educational, energetic, emotional, challenge, storytelling, deep. music library = `data/music/library.json` merged with `server/music_refs.json` (commercial songs as references only, never downloaded).
5b. sfx: auto placement after layout (see `sfx` above). starter sounds are synthesized by `server/sfx_seed.py` (ffmpeg lavfi) on startup when `data/sfx` is empty.
6. broll: optional, only if chat or user adds it.
7. cover: frame at `cover.at`, title text burned with pillow → cover.jpg.
8. render: ffmpeg trim/concat kept segments (each with its clip transform and, for a behind title, the giant word composited under the person matte), punch-in zoom every ~3s alternating 1.0/1.12 on segments, overlay broll, headlines, the caption track, clean the voice (`audio.clean_voice`), mix music, then mix sfx (adelay + amix, after the music duck). output 1080x1920 h264 (h264_videotoolbox) aac 48k. `split_frame.png` is reused while newer than cover.jpg.

## exports

a fast transcode of the current `out.mp4` (hard linked first, so a render finishing mid-export can't swap it), one ffmpeg at a time per project on its own worker, never blocking renders. queued/running exports resume on server start. h264/hevc via videotoolbox (`-tag:v hvc1` on hevc for QuickTime/Safari), `prores_videotoolbox` 10-bit 422 for master, aac audio, `+faststart`. quality maps to bitrate: 14/8/4 Mbps at 1080x1920 (scaled by pixel count^0.75, hevc x0.6), small preset 1.6/0.9/0.6 Mbps + 96k audio (~8 MB a minute), master profile hq/standard/lt. `blur` fit = split: a quarter size scaled-to-fill copy, boxblur, darkened, scaled back up, under the fit-scaled frame. `crop` = center crop to fill. `face` = a crop that moves per segment to keep the face (from `render.faces`) a third down the frame, center crop where there's no face. preset fit defaults stay `blur`: exports crop the master, and a face crop on 4:5, 1:1 and especially 16:9 can cut off the burned-in captions and headlines, so face is opt-in.

## mcp

`server/mcp_server.py` is a stdio MCP server over this REST api (`CUTROOM_URL`, default `http://127.0.0.1:8787`): list/get/patch projects, chat notes, render + status, export presets and exports, sequences, undo/redo, `find_shorts` and `short_to_sequence`.

## chat

POST chat runs `claude -p --output-format json` (the user's existing claude plan, nothing else) with: the current project.json minus chat, the kept transcript with output timestamps, the music library and broll list, and the user message. the segments table (index, output range, zoom, layout, title) and the retention rubric. claude must return json `{"reply": "...", "patch": {...partial project.json...}}`, which may set `segments[{i, layout, title}]`, `titles` and `sfx` (the prompt includes `server/sfx.md` and the sfx list). backend applies patch, appends both turns to chat, re-renders. if claude is missing or fails, reply with the error text, no patch.
