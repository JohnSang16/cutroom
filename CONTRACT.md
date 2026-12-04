# cutroom: api contract

local ai reel editor. drop a raw take (retakes, ums, pauses), get a cut 9:16 reel with captions, music, zooms, b-roll and a cover. chat to nitpick, it re-renders.

stack: python 3 + fastapi backend in `server/` (uv venv at `server/.venv`, run `uv run uvicorn app:app --port 8787` from `server/`). react + vite + ts frontend in `web/`, dev server proxies `/api` and `/media` to `http://localhost:8787`. fastapi also serves `web/dist` at `/` when built.

everything lives inside this repo. data dir: `data/` (gitignored).

```
data/
  projects/<id>/raw.<ext>       uploaded take
  projects/<id>/project.json    full state (shape below)
  projects/<id>/words.json      whisper word timestamps
  projects/<id>/out.mp4         latest render
  projects/<id>/cover.jpg
  music/<slug>.mp3 + music/library.json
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
  "captions": {"enabled": true, "max_words": 3, "style": "bold", "position": 0.68},
  "music": {"track": "graze-the-roof", "volume": 0.12, "duck": true},
  "broll": [{"file": "lifestyle/deadlift.mov", "at": 12.3, "dur": 2.5}],
  "hook": "here's exactly how i edit every reel with ai.",
  "cover": {"title": "how i edit reels with ai", "at": 1.2},
  "render": {"url": "/media/a1b2c3/out.mp4?v=3", "version": 3, "seconds": 41.2},
  "chat": [{"role": "user|assistant", "text": "..."}]
}
```

- `words[].reason`: why a word was cut: `"filler" | "retake" | "false_start" | "silence" | "user"` or null when kept.
- `segments`: source-time ranges kept, in output order. derived from kept words + padding, but stored so zoom per segment survives.
- `broll[].at` is output time, not source time.
- `render.seconds`: how long the last render took.
- `segments[].layout`: `"full"` (default, talking head fills the frame) or `"split"`: 1080x1920 #0a0a0a dot grid, top card (40,250 1000x790) shows the b-roll active then or else `cover.jpg`, speaker in the bottom card (40,1160 1000x720), both 24px radius with a thin light border, captions centered between the cards. zoom (punch-in) works in both.
- `segments[].title`: optional headline, bold white on a red (#d81f26) box at the top while that segment plays. split segments without a title carry the last title forward (the section headline).
- `titles`: headlines in OUTPUT time independent of segments. while one shows it hides any segment headline under it.
- `script_slug`: the planned script (POST /api/script) this take was recorded from, set by the upload form.
- `structure`: retention analysis in OUTPUT time, written by the structure step. `clock` is per second: seconds since the last hook/rehook. `gaps`: stretches over 25s without a hook or rehook (the video start counts as an anchor). `sections[].i0/i1` are word indexes, so a words PATCH recomputes section times, clock and gaps without claude. `missing_beats` is only filled when `script_slug` is set. rubric: `server/retention.md`.

## endpoints

| method | path | body | returns |
|---|---|---|---|
| GET | /api/projects | | `[{id,name,status,created,render,cover_url}]` |
| POST | /api/projects | multipart `file`, optional `name`, optional `script_slug` (400 if unknown) | project.json (status processing, pipeline auto starts) |
| GET | /api/projects/{id} | | project.json |
| DELETE | /api/projects/{id} | | `{ok:true}` |
| PATCH | /api/projects/{id} | partial project.json (words kept flags, segments incl. `[{i, zoom?, layout?, title?}]` per index (title "" clears), titles (full list), captions, music, broll, cover, name) | project.json, triggers re-render unless only `name` changed |
| POST | /api/projects/{id}/chat | `{"message": "music too loud there"}` | project.json with new chat turn appended, re-render started |
| POST | /api/projects/{id}/render | | project.json (status rendering) |
| GET | /api/styles | | `[{name, knobs}]` from styles/*.md |
| POST | /api/script | `{"topic": str, "draft"?: str, "seconds"?: int (default 60, 10..600)}` | `{slug, topic, draft, seconds, source: "claude"\|"template", created, hook_options: [3], outline: [{kind, line}], rehooks: [{at_seconds, line}], cta, notes}`, saved to `data/scripts/<slug>.json` |
| GET | /api/script/rubric | | `server/retention.md` as text/markdown |
| GET | /api/scripts | | saved scripts, newest first |
| GET | /api/music | | `[{slug,title,mood,file,url}]` |
| POST | /api/music | `{"url": "https://youtube..."}` or multipart `file` + `mood` | track |
| GET | /api/broll | | `[{file,folder,kind:"image|video",url}]` |
| POST | /api/broll | multipart `file`, `folder` | item |
| GET | /media/... | | static files from `data/` (`/media/<id>/out.mp4`, `/media/music/x.mp3`, `/media/broll/...`) |

frontend polls GET /api/projects/{id} every 1s while status is processing or rendering.

## pipeline

1. copy: save upload, ffprobe metadata.
2. listen: faster-whisper (word_timestamps=True) → words.json.
3. takes: cut fillers (um, uh, like-as-filler is out of scope), silences > 0.35s trimmed to 0.12s, and retakes: when a phrase of 3+ words repeats within ~15s, keep the later take and mark the earlier one `retake`. false starts: a short fragment (≤4 words) followed by a pause and a restart that shares its first word.
3b. structure: claude labels the kept lines (OUTPUT times) as hook/body/rehook/cta against `server/retention.md`, names a headline per section, writes rewrite suggestions and a score, and compares against the linked script if any. without claude (or on failure, or `CUTROOM_CLAUDE=0`): first line = hook, last line = cta if it says follow/comment/save/link/subscribe, lines with but/now/second in the first 3 words or "here's the thing"/"the real reason" = rehook. gaps and clock are always computed from the sections. then auto layout: each section start segment gets `split` + its headline, segments under b-roll get `split`, and no full run lasts over ~6s, so the look changes every 3 to 6s.
4. captions: 2 to 3 words per cue from kept words, uppercase, white with black stroke, rendered as png overlays with pillow (this ffmpeg build has NO libass and NO drawtext).
5. music: pick a track from the library by mood (claude if available, else first track), volume 0.12, ducked under voice.
6. broll: optional, only if chat or user adds it.
7. cover: frame at `cover.at`, title text burned with pillow → cover.jpg.
8. render: ffmpeg trim/concat kept segments, punch-in zoom every ~3s alternating 1.0/1.12 on segments, overlay caption pngs, overlay broll, mix music. output 1080x1920 h264 (h264_videotoolbox) aac.

## chat

POST chat runs `claude -p --output-format json` (the user's existing claude plan, nothing else) with: the current project.json minus chat, the kept transcript with output timestamps, the music library and broll list, and the user message. the segments table (index, output range, zoom, layout, title) and the retention rubric. claude must return json `{"reply": "...", "patch": {...partial project.json...}}`, which may set `segments[{i, layout, title}]` and `titles`. backend applies patch, appends both turns to chat, re-renders. if claude is missing or fails, reply with the error text, no patch.
