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
    {"key": "captions", "label": "adding subtitles"},
    {"key": "music", "label": "adding music"},
    {"key": "broll", "label": "adding pictures"},
    {"key": "cover", "label": "making your cover"},
    {"key": "render", "label": "putting it all together"}
  ],
  "source": {"file": "raw.mov", "duration": 132.4, "width": 1080, "height": 1920, "fps": 30},
  "words": [{"i": 0, "w": "this", "s": 0.75, "e": 0.91, "kept": true, "reason": null}],
  "segments": [{"s": 0.70, "e": 4.10, "zoom": 1.0}],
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

## endpoints

| method | path | body | returns |
|---|---|---|---|
| GET | /api/projects | | `[{id,name,status,created,render,cover_url}]` |
| POST | /api/projects | multipart `file`, optional `name` | project.json (status processing, pipeline auto starts) |
| GET | /api/projects/{id} | | project.json |
| DELETE | /api/projects/{id} | | `{ok:true}` |
| PATCH | /api/projects/{id} | partial project.json (words kept flags, segments, captions, music, broll, cover, name) | project.json, triggers re-render unless only `name` changed |
| POST | /api/projects/{id}/chat | `{"message": "music too loud there"}` | project.json with new chat turn appended, re-render started |
| POST | /api/projects/{id}/render | | project.json (status rendering) |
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
4. captions: 2 to 3 words per cue from kept words, uppercase, white with black stroke, rendered as png overlays with pillow (this ffmpeg build has NO libass and NO drawtext).
5. music: pick a track from the library by mood (claude if available, else first track), volume 0.12, ducked under voice.
6. broll: optional, only if chat or user adds it.
7. cover: frame at `cover.at`, title text burned with pillow → cover.jpg.
8. render: ffmpeg trim/concat kept segments, punch-in zoom every ~3s alternating 1.0/1.12 on segments, overlay caption pngs, overlay broll, mix music. output 1080x1920 h264 (h264_videotoolbox) aac.

## chat

POST chat runs `claude -p --output-format json` (the user's existing claude plan, nothing else) with: the current project.json minus chat, the kept transcript with output timestamps, the music library and broll list, and the user message. claude must return json `{"reply": "...", "patch": {...partial project.json...}}`. backend applies patch, appends both turns to chat, re-renders. if claude is missing or fails, reply with the error text, no patch.
