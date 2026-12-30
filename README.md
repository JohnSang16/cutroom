<div align="center">
  <img src="docs/img/cutroom-logo.png" width="420" alt="cutroom">
  <p><b>Film one raw take. Get back a finished 9:16 reel.</b></p>
  <p>A local AI reel editor for Mac. Your video never leaves your computer.</p>
  <p><a href="#quick-start">Quick start</a> is three commands.</p>

  ![Python 3.12+](https://img.shields.io/badge/python-3.12%2B-3776AB)
  ![React + Vite](https://img.shields.io/badge/ui-React%20%2B%20Vite-61DAFB)
  ![macOS](https://img.shields.io/badge/platform-macOS-lightgrey)
  ![Local first](https://img.shields.io/badge/video-stays%20on%20your%20computer-7d8eff)
</div>

<br>

![The cutroom home screen: drop a raw take, plan a video, recent projects](docs/img/home.png)

## Why cutroom

Posting a reel every day means editing a reel every day. Filming is quick. The time goes to cutting the retakes, ums and dead air, then captions, sound effects and a check that the structure holds attention.

cutroom does that whole pass. Drop in one unedited take and get a finished vertical cut. If something is off, type a note, the way you would tell a human editor.

## What you get

- **Cuts that sound right.** Word level transcript with faster-whisper. Fillers, retakes and silence are removed, and the best take of each line is kept. Whisper hallucinations on silence are dropped.
- **Captions in your style.** One to three words at a time, driven by the style sheets in [`styles/`](styles) (`hourglass`, `gus`, `sarah`, `pov`).
- **A structure check.** Hook, body, rehook, CTA. It flags any 25 second stretch with no rehook and scores the reel against [`server/retention.md`](server/retention.md).
- **Sound effects that land.** 31 sounds placed by the rules in [`server/sfx.md`](server/sfx.md). Meme sounds only go on funny reels.
- **Music with a start point.** A mood library of 27 reference songs, plus mp3s added by URL or upload, with a "start at" picker.
- **Face aware framing.** Crops and caption position follow your face using Apple Vision, so captions never sit on it.
- **Clean voice and loudness.** Optional noise reduction, compression and de-essing for phone audio, then a final mix normalized to -14 LUFS.
- **Edit by chat.** "Vine boom after the 200 dollars line." Every change is one undo step.
- **A real timeline.** Transcript, captions, B-roll and music tabs, a multi track timeline, sequences, and undo and redo.
- **Plan before you film.** Give it a topic and get hooks, an outline, rehooks at 25s and 50s, and a CTA.
- **Study a reel.** Point it at a creator's post and it measures the edit (cuts, punch ins, sound hits, music tempo, caption look) into a recipe you can apply to your own project.
- **Remix clips like a reference.** Pick a set of clips and photos, paste an Instagram or TikTok link (video or photo post), write a prompt. It watches your footage, works out what the reference is going for and cuts one reel in that style. Then keep prompting: "@handle but faster", or paste another link.
- **Long video to shorts.** Picks standalone clips from a long recording and snaps them to word boundaries.
- **Export for anywhere.** Reels, TikTok, Shorts, 4:5 feed, square, landscape, 4K vertical, a small share file, ProRes master and audio only. Plus SRT, VTT and a cover JPG.

![The cutroom editor: preview, tools and a multitrack timeline with titles, video, voice, music and sfx](docs/img/editor.png)
<sub>The editor. A real timeline with title, video, voice, music and sound effect tracks.</sub>

![The cutroom export screen: destinations, settings, a ready to copy post caption and the render queue](docs/img/export.png)
<sub>Export. Pick destinations, copy the post caption, and grab the cover JPG.</sub>

## Quick start

You need a Mac with [uv](https://docs.astral.sh/uv/), [Node](https://nodejs.org/), [ffmpeg](https://ffmpeg.org/) and the [Claude Code CLI](https://claude.com/claude-code) installed.

```bash
git clone https://github.com/JohnSang16/cutroom.git
cd cutroom
sh app/build.sh
```

That builds the UI and wraps everything as `cutroom.app` in the repo root. Open it, drop a take, and pick a style. The first upload downloads the Whisper model (about 460 MB for `small`). Rebuild with `sh app/build.sh` after code changes.

> [!NOTE]
> Prefer a browser or working on the code? Run the backend and the dev UI separately.
> ```bash
> cd server && uv run uvicorn app:app --port 8787
> cd web && npm install && npm run dev
> ```

## How it works

1. **Listen.** faster-whisper produces word level timestamps.
2. **Cut.** `cuts.py` removes fillers, retakes and silence. Claude picks the best take of each line.
3. **Build.** Captions, layouts, headlines, sound effects, music and a cover are added from the style sheet and the rule files.
4. **Check.** `structure.py` splits the reel into sections, runs the 25 second clock and flags missing rehooks.
5. **Render.** ffmpeg and Pillow render the master, then export presets are made from it.
6. **Iterate.** Notes you type go to Claude, which patches the project, and the reel re-renders.

The project file `data/projects/<id>/project.json` is the single source of truth, an edit decision list the UI and the server both read. The full API is in [`CONTRACT.md`](CONTRACT.md).

### What is in the repo

| Path | What it is |
| --- | --- |
| `server/` | FastAPI backend: pipeline, cuts, render, chat, structure, face framing, study |
| `web/` | React, Vite and TypeScript UI |
| `styles/` | One markdown page per editing style |
| `server/retention.md`, `hooks.md`, `sfx.md` | The rules the editor runs on, edit them to change behavior |
| `docs/` | Specs and [the research](docs/editing-research.md) behind the numbers |
| `app/` | Builds `cutroom.app` |

### Configuration

| Variable | Default | What it does |
| --- | --- | --- |
| `CUTROOM_WHISPER_MODEL` | `small` | Whisper model size |
| `CUTROOM_CLAUDE` | on | Set to `0` for no Claude calls in the pipeline. Chat degrades to an error reply |
| `CUTROOM_LLM_TAKES` | on | Set to `0` to keep Claude's keyword and mood pass but not let it cut words |
| `CUTROOM_URL` | `http://127.0.0.1:8787` | Where the MCP server finds the app |

### Use it from Claude

cutroom ships an MCP server so Claude can list projects, patch an edit, render and export. See [`docs/mcp.md`](docs/mcp.md).

```bash
claude mcp add cutroom -- uv --directory ~/dev/projects/cutroom/server run python mcp_server.py
```

### Test it

```bash
cd server
./test_media/make.sh                                   # builds a test take with a retake, ums and pauses
CUTROOM_CLAUDE=0 uv run uvicorn app:app --port 8787
curl -F file=@test_media/raw.mp4 -F name=test localhost:8787/api/projects
uv run python cuts.py && uv run python structure.py    # pure logic self checks
```

## FAQ

**Does anything leave my computer?**
Your video and audio do not. Transcription, cutting, rendering and face detection all run locally. The transcript text and your chat notes are sent to Claude through the `claude` CLI. Set `CUTROOM_CLAUDE=0` to turn that off.

**What does it cost to run?**
It uses your Claude plan through the CLI, no API key. About two calls per upload and one per chat note. Each call runs lean, with no tools, MCP or project memory, so overhead is about 590 tokens instead of tens of thousands, and answers are cached.

**What platform is it for?**
Mac. Face framing runs on Apple Vision and the desktop window is native.

**Is the music copyrighted?**
The library holds references, not audio. Add the song in the Instagram app after export, which is where licensed music belongs.

## Status

Built around a daily posting workflow and improving with every reel. Next up is emphasis zooms, a quick zoom in on a punch word and back out.

## Contributing

Issues and pull requests are welcome. The contract in [`CONTRACT.md`](CONTRACT.md) is the best place to start.

## License

No license yet, all rights reserved.
