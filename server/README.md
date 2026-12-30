# cutroom server

fastapi backend for cutroom. spec: `../CONTRACT.md`.

## run

```
cd server && uv run uvicorn app:app --port 8787
```

first upload downloads the whisper model (~460mb for `small`). data lives in `../data/` (gitignored). if `../web/dist` exists it is served at `/`.

## env

- `CUTROOM_WHISPER_MODEL` whisper model, default `small`
- `CUTROOM_CLAUDE=0` no claude calls in the pipeline (script pass, mood tag). chat still tries and degrades to an error reply
- `CUTROOM_VAULT_NOTES` folder for study notes, reel notes and `cutroom-rules.md`
- `CUTROOM_LLM_TAKES=0` keep the claude script pass for keywords/mood but don't let it cut words

## files

- `app.py` endpoints
- `pipeline.py` storage, background jobs, pipeline steps, music/broll libraries
- `cuts.py` pure cut logic, `uv run python cuts.py` self-checks it
- `render.py` ffmpeg render, pillow captions and cover
- `chat.py` `claude -p` helper and prompts
- `study.py` studies a reference post into a note, an @handle and a blueprint
- `browser.py` private headless Chrome for photo and login walled posts, one visible login window when a site insists. `uv run python browser.py` self-checks it
- `remix.py` many clips to one reel in a reference's style, `uv run python remix.py` self-checks it
- `structure.py` pure retention logic (sections, 25s clock, gaps, heuristic suggestions, auto layout, script fallback), `uv run python structure.py` self-checks it
- `retention.md` retention rubric, loaded by the structure pass, chat and the script coach. edit it to change scoring
- `hooks.md` hook patterns for the script coach (`[topic]` gets filled in by the no-claude fallback)

## test

```
./test_media/make.sh   # builds test_media/raw.mp4 (retake, um, long pauses)
CUTROOM_CLAUDE=0 uv run uvicorn app:app --port 8787
curl -F file=@test_media/raw.mp4 -F name=test localhost:8787/api/projects
```

retention + split layout: `./test_media/make_hourglass.sh` builds `test_media/hourglass.mp4`, a ~66s take (hook, body, rehook at ~25s, body, cta) over `previews/frame.jpg`. sample frames: `test_media/frame_split.png`, `frame_full.png`, `frame_broll_split.png`.
