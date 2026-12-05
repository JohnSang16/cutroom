# cutroom: api contract

local ai reel editor. drop a raw take (retakes, ums, pauses), get a cut 9:16 reel with captions, music, zooms, b-roll and a cover. chat to nitpick, it re-renders.

stack: python 3 + fastapi backend in `server/` (uv venv at `server/.venv`, run `uv run uvicorn app:app --port 8787` from `server/`). react + vite + ts frontend in `web/`, dev server proxies `/api` and `/media` to `http://localhost:8787`. fastapi also serves `web/dist` at `/` when built. the desktop window (`server/desktop.py`, pywebview) turns on `ALLOW_DOWNLOADS` so `<a download>` saves files.

everything lives inside this repo. data dir: `data/` (gitignored).

```
data/
  projects/<id>/raw.<ext>       uploaded take
  projects/<id>/project.json    full state (shape below)
  projects/<id>/words.json      whisper word timestamps
  projects/<id>/out.mp4         latest render
  projects/<id>/cover.jpg + cover.key   cover is remade only when (source, frame time, title) changes
  projects/<id>/exports/<file>          export deliverables
  projects/<id>/sequences/<sid>.json/.mp4   inactive sequences: EDL snapshot + its last render
  projects/<id>/history.json            undo/redo stacks for the active sequence
  music/<slug>.mp3 + music/library.json
  sfx/<category>/<name>.wav     sound effects (categories: transition, suspense, popup, meme, reward, money, wake)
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
  "segments": [{"s": 0.70, "e": 4.10, "zoom": 1.0, "layout": "split", "title": "The Hourglass Effect"}],
  "titles": [{"at": 24.0, "dur": 3.0, "text": "The Tactical Method Of Writing Rehooks"}],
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
  "captions": {"enabled": true, "max_words": 3, "style": "bold", "position": 0.68, "active_word": true, "highlight": "#ffd400"},
  "audio": {"clean_voice": "off | light | normal | strong"},
  "music": {"track": "graze-the-roof", "volume": 0.12, "duck": true, "start": 0, "reference": null},
  "sfx": [{"at": 4.2, "name": "whoosh", "gain_db": -14}],
  "broll": [{"file": "lifestyle/deadlift.mov", "at": 12.3, "dur": 2.5}],
  "hook": "here's exactly how i edit every reel with ai.",
  "cover": {"title": "how i edit reels with ai", "at": 1.2},
  "render": {"url": "/media/a1b2c3/out.mp4?v=3", "version": 3, "seconds": 41.2, "faces": [[0.0, [0.5, 0.42, 0.3, 0.2]], [3.1, null]]},
  "shorts": [{"start": 12.4, "end": 48.0, "i0": 40, "i1": 151, "title": "why retakes win", "hook": "...", "why": "...", "score": 8}],
  "render_progress": null,
  "exports": [{"id": "e1a2b3", "preset": "feed", "label": "Feed post 4:5", "status": "queued|running|done|error|cancelled",
               "progress": 0.0, "url": "/media/a1b2c3/exports/how-i-edit-reels-feed-v3.mp4", "file": "how-i-edit-reels-feed-v3.mp4",
               "size_bytes": 0, "seconds": 0.0, "error": null, "created": "iso", "version": 3,
               "settings": {"fit": "blur", "quality": "balanced", "fps": 30, "range": null, "w": 1080, "h": 1350, "codec": "h264",
                            "sequence": {"id": "s1", "name": "Sequence 01"}}}],
  "sequences": [{"id": "s1", "name": "Sequence 01", "created": "iso", "updated": "iso"}],
  "active_sequence": "s1",
  "can_undo": false, "can_redo": false, "undo_label": null,
  "chat": [{"role": "user|assistant", "text": "..."}]
}
```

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
- `segments[].layout`: `"full"` (default, talking head fills the frame) or `"split"`: 1080x1920 #0a0a0a dot grid, top card (40,250 1000x790) shows the b-roll active then or else `cover.jpg`, speaker in the bottom card (40,1160 1000x720), both 24px radius with a thin light border, captions centered between the cards. zoom (punch-in) works in both.
- `segments[].title`: optional headline, bold white on a red (#d81f26) box at the top while that segment plays. split segments without a title carry the last title forward (the section headline).
- `titles`: headlines in OUTPUT time independent of segments. while one shows it hides any segment headline under it.
- `music.start`: seconds into the track where the song section starts (default 0). the render seeks the music input there (`-ss` before `-i`, still looped and ducked). PATCH `{"music": {"start": 65}}` or chat ("use the chorus, starting at 1:05").
- `music.reference`: set by each render when the picked track is a reference entry (no file): the track object (`title`, `artist?`, `mood`, `ig_search`). the render mixes no music then; the ui shows a small hint to add it in the Instagram app (or attach a real file via upload or link). null otherwise.
- `sfx`: sound effects in OUTPUT time, `name` from GET /api/sfx, `gain_db` applied to the file (default -14, sits under the voice). auto placed after layout (whoosh on zoom/layout changes, impact on headline starts, register on money words, a riser ending on each rehook start, ding/puff from the claude structure pass), then capped: 1 per 2s, 6 per 30s, priority impact > riser > register > ding > puff > whoosh. a words PATCH re-places them. rubric: `server/sfx.md`.
- `script_slug`: the planned script (POST /api/script) this take was recorded from, set by the upload form.
- `structure`: retention analysis in OUTPUT time, written by the structure step. `clock` is per second: seconds since the last hook/rehook. `gaps`: stretches over 25s without a hook or rehook (the video start counts as an anchor). `sections[].i0/i1` are word indexes, so a words PATCH recomputes section times, clock and gaps without claude. `missing_beats` is only filled when `script_slug` is set. rubric: `server/retention.md`.

## endpoints

| method | path | body | returns |
|---|---|---|---|
| GET | /api/projects | | `[{id,name,status,created,render,cover_url}]` |
| POST | /api/projects | multipart `file`, optional `name`, optional `script_slug` (400 if unknown) | project.json (status processing, pipeline auto starts) |
| GET | /api/projects/{id} | | project.json |
| DELETE | /api/projects/{id} | | `{ok:true}` |
| PATCH | /api/projects/{id} | partial project.json (words kept flags, segments incl. `[{i, zoom?, layout?, title?}]` per index (title "" clears), titles (full list), captions, audio, music, broll, sfx (full list), cover, name). remove or move one sfx by sending the edited full `sfx` list | project.json, triggers re-render unless only `name` changed |
| POST | /api/projects/{id}/chat | `{"message": "music too loud there"}` | project.json with new chat turn appended, re-render started |
| POST | /api/projects/{id}/render | | project.json (status rendering) |
| POST | /api/projects/{id}/render/cancel | | project.json. drops a queued render and kills the running ffmpeg: status back to `ready` with the old `out.mp4`, or `error` "Render cancelled" if there's none |
| POST | /api/projects/{id}/undo, /redo | | project.json, re-render started. 409 when there's nothing to undo/redo |
| POST | /api/projects/{id}/shorts | | project.json with `shorts` filled. claude reads the active sequence's take (words an earlier short cut as `outside short` count again) and can take a minute. 400 with no transcript, 502 when claude fails |
| POST | /api/projects/{id}/shorts/{i}/sequence | | project.json: duplicates the active sequence into a new one named after the candidate, cuts every word outside its range (`outside short`, an undo step `short`), sets `hook` and `cover.title`, re-renders. 404 for an unknown index, 409 while rendering |
| GET | /api/export/presets | | `[{key, label, w, h, aspect: "9:16"\|"4:5"\|"1:1"\|"16:9"\|null, codec: "h264"\|"hevc"\|"prores"\|"aac", fit: "blur"\|null, ext, est_mbps}]` in display order: reels, tiktok, shorts, feed, square, landscape, uhd (2160x3840 hevc), small (720x1280), master (prores .mov), audio (.m4a). est bytes = est_mbps * 1e6 / 8 * seconds |
| POST | /api/projects/{id}/exports | `{"presets": [key], "fit"?: "crop"\|"blur"\|"face", "quality"?: "high"\|"balanced"\|"small", "fps"?: 24\|25\|30, "range"?: {"s", "e"}}` (range in output seconds, options apply to every preset, fit only to non 9:16) | project.json with one queued record per preset. 400 on unknown preset/bad range, 409 when there's no render yet or the project is processing |
| DELETE | /api/projects/{id}/exports/{eid} | | project.json. kills it if running, deletes the file and the record |
| POST | /api/projects/{id}/exports/{eid}/cancel | | project.json, record kept with status `cancelled` |
| POST | /api/projects/{id}/exports/{eid}/reveal | | `{ok:true}`, `open -R` on the file. 409 if not done |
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
| POST | /api/music | `{"url": "https://youtube..."}` or multipart `file` + optional `mood`, `title` | track. a title matching a reference entry attaches the mp3 to it |
| GET | /api/sfx | | `[{name,category,file,url}]` |
| POST | /api/sfx | multipart `file` (wav/mp3/m4a/aac/ogg) + `category` | item |
| GET | /api/broll | | `[{file,folder,kind:"image|video",url}]` |
| POST | /api/broll | multipart `file`, `folder` | item |
| GET | /media/... | | static files from `data/` (`/media/<id>/out.mp4`, `/media/music/x.mp3`, `/media/broll/...`, `/media/sfx/<category>/<name>.wav`) |

frontend polls GET /api/projects/{id} every 1s while status is processing or rendering (and while an export is queued or running).

sequence create/activate/delete return 409 while status is processing or rendering. 404 for an unknown export or sequence id.

## pipeline

1. copy: save upload, ffprobe metadata.
2. listen: faster-whisper (word_timestamps=True) → words.json.
3. takes: cut fillers (um, uh, like-as-filler is out of scope), silences > 0.35s trimmed to 0.12s, and retakes: when a phrase of 3+ words repeats within ~15s, keep the later take and mark the earlier one `retake`. false starts: a short fragment (≤4 words) followed by a pause and a restart that shares its first word.
3b. structure: claude labels the kept lines (OUTPUT times) as hook/body/rehook/cta against `server/retention.md`, names a headline per section, writes rewrite suggestions and a score, and compares against the linked script if any. without claude (or on failure, or `CUTROOM_CLAUDE=0`): first line = hook, last line = cta if it says follow/comment/save/link/subscribe, lines with but/now/second in the first 3 words or "here's the thing"/"the real reason" = rehook. gaps and clock are always computed from the sections. then auto layout: each section start segment gets `split` + its headline, segments under b-roll get `split`, and no full run lasts over ~6s, so the look changes every 3 to 6s.
4. captions: 2 to 3 words per cue from kept words, in the caption style's font, stroke and shadow, drawn with pillow (this ffmpeg build has NO libass and NO drawtext): one png per (cue, active word) state, cached in `data/cache/captrack`, played by the concat demuxer into ONE qtrle alpha band (`server/caption_track.py`), overlaid once with x/y expressions that move it per cue (split vs full, face safe).
5. music: pick a track from the library by mood (claude if available, else first track; tracks with a file first, then reference list A on ties), volume 0.12, ducked under voice. moods: chill, hype, upbeat, sad, cinematic, funny, inspiring, educational, energetic, emotional, challenge, storytelling, deep. music library = `data/music/library.json` merged with `server/music_refs.json` (commercial songs as references only, never downloaded).
5b. sfx: auto placement after layout (see `sfx` above). starter sounds are synthesized by `server/sfx_seed.py` (ffmpeg lavfi) on startup when `data/sfx` is empty.
6. broll: optional, only if chat or user adds it.
7. cover: frame at `cover.at`, title text burned with pillow → cover.jpg.
8. render: ffmpeg trim/concat kept segments, punch-in zoom every ~3s alternating 1.0/1.12 on segments, overlay broll, headlines, the caption track, clean the voice (`audio.clean_voice`), mix music, then mix sfx (adelay + amix, after the music duck). output 1080x1920 h264 (h264_videotoolbox) aac 48k. `split_frame.png` is reused while newer than cover.jpg.

## exports

a fast transcode of the current `out.mp4` (hard linked first, so a render finishing mid-export can't swap it), one ffmpeg at a time per project on its own worker, never blocking renders. queued/running exports resume on server start. h264/hevc via videotoolbox (`-tag:v hvc1` on hevc for QuickTime/Safari), `prores_videotoolbox` 10-bit 422 for master, aac audio, `+faststart`. quality maps to bitrate: 14/8/4 Mbps at 1080x1920 (scaled by pixel count^0.75, hevc x0.6), small preset 1.6/0.9/0.6 Mbps + 96k audio (~8 MB a minute), master profile hq/standard/lt. `blur` fit = split: a quarter size scaled-to-fill copy, boxblur, darkened, scaled back up, under the fit-scaled frame. `crop` = center crop to fill. `face` = a crop that moves per segment to keep the face (from `render.faces`) a third down the frame, center crop where there's no face. preset fit defaults stay `blur`: exports crop the master, and a face crop on 4:5, 1:1 and especially 16:9 can cut off the burned-in captions and headlines, so face is opt-in.

## mcp

`server/mcp_server.py` is a stdio MCP server over this REST api (`CUTROOM_URL`, default `http://127.0.0.1:8787`): list/get/patch projects, chat notes, render + status, export presets and exports, sequences, undo/redo, `find_shorts` and `short_to_sequence`.

## chat

POST chat runs `claude -p --output-format json` (the user's existing claude plan, nothing else) with: the current project.json minus chat, the kept transcript with output timestamps, the music library and broll list, and the user message. the segments table (index, output range, zoom, layout, title) and the retention rubric. claude must return json `{"reply": "...", "patch": {...partial project.json...}}`, which may set `segments[{i, layout, title}]`, `titles` and `sfx` (the prompt includes `server/sfx.md` and the sfx list). backend applies patch, appends both turns to chat, re-renders. if claude is missing or fails, reply with the error text, no patch.
