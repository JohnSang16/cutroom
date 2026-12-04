# cutroom v2 spec: export, sequences, undo, render progress

Shared contract for the server (`server/`) and web (`web/`) work. Both sides build to this. When it lands, the backend folds these endpoints into `CONTRACT.md`.

## 1. Exports (derived deliverables from the master render)

The master render stays `out.mp4` (1080x1920 h264, made by `render.render`). An export is a fast ffmpeg transcode of the **current master** into a delivery format. It does not re-run the edit pipeline.

`GET /api/export/presets` returns a list in display order:

| key | label | w x h | fit default | codec | note |
|---|---|---|---|---|---|
| reels | Instagram Reels | 1080x1920 | n/a | h264 | |
| tiktok | TikTok | 1080x1920 | n/a | h264 | |
| shorts | YouTube Shorts | 1080x1920 | n/a | h264 | |
| feed | Feed post 4:5 | 1080x1350 | blur | h264 | |
| square | Square 1:1 | 1080x1080 | blur | h264 | |
| landscape | Landscape 16:9 | 1920x1080 | blur | h264 | |
| uhd | 4K vertical | 2160x3840 | n/a | hevc | upscaled from the 1080 master |
| small | Small share | 720x1280 | n/a | h264 | for texting or Slack, aims under ~8 MB a minute |
| master | Master ProRes | 1080x1920 | n/a | prores | .mov, for another editor |
| audio | Audio only | n/a | n/a | aac | .m4a |

Each item: `{key, label, w, h, aspect: "9:16"|"4:5"|"1:1"|"16:9"|null, codec, fit: "crop"|"blur"|null, ext, est_mbps}`. `est_mbps` is used for the size estimate (est bytes = est_mbps * 1e6 / 8 * seconds).

`fit`: `crop` = center crop to fill. `blur` = scaled to fit inside the frame over a blurred, darkened, cropped-to-fill copy of itself.

`POST /api/projects/{id}/exports`
body: `{"presets": ["reels", "feed"], "fit"?: "crop"|"blur", "quality"?: "high"|"balanced"|"small", "fps"?: 24|25|30, "range"?: {"s": float, "e": float}}`. `range` is in OUTPUT seconds. The optional keys apply to every preset in the call. Default quality is `balanced`.
returns: project.json. Each preset adds one record to the front of `p.exports`. Returns 409 `{detail}` if there's no master render yet or the project is processing.

Export record:
```json
{"id": "e1a2b3", "preset": "feed", "label": "Feed post 4:5", "status": "queued|running|done|error|cancelled",
 "progress": 0.0, "url": "/media/<pid>/exports/<file>", "file": "how-i-edit-reels-feed-v3.mp4",
 "size_bytes": 0, "seconds": 0.0, "error": null, "created": "iso", "version": 3,
 "settings": {"fit": "blur", "quality": "balanced", "fps": 30, "range": null, "w": 1080, "h": 1350, "codec": "h264"}}
```
- Exports run on their own queue (one ffmpeg at a time per project, separate from the render worker), so editing keeps going while exports run.
- `progress` is 0..1, written at most about 2 times a second (ffmpeg `-progress`).
- `version` is the `render.version` it was made from. The UI flags an export as `stale` when it's older than the current render.
- `DELETE /api/projects/{id}/exports/{eid}` cancels it if running, deletes the file and the record.
- `POST /api/projects/{id}/exports/{eid}/reveal` runs `open -R <file>` (shows it in Finder). Returns `{ok: true}`.
- `GET /api/projects/{id}/captions.srt` and `/captions.vtt` give caption cues in output time, from `cuts.cues` using the project's `captions.max_words`. Served as a download (`Content-Disposition: attachment`).
- `GET /media/<pid>/cover.jpg` already exists. It's the cover download.

## 2. Render progress + cancel

- During `run_render`'s main ffmpeg pass, `p.render_progress` goes 0..1 (throttled about 2/s). It's null when idle.
- `POST /api/projects/{id}/render/cancel` kills the running render ffmpeg. If an older `out.mp4` exists, status goes back to `ready` with the old render kept. If not, status is `error` with error `"Render cancelled"`. Any queued render is dropped too.

## 3. Sequences (alternate cuts of the same take)

- `p.sequences`: `[{"id": "s1", "name": "Sequence 01", "created": iso, "updated": iso}]`, plus `p.active_sequence: "s1"`. Old projects get a single `Sequence 01` lazily (on load or first sequence call).
- The top-level EDL fields always hold the ACTIVE sequence. EDL fields: `words` (kept + reason), `segments`, `titles`, `captions`, `music`, `sfx`, `broll`, `cover`, `hook`, `style_sheet`, `structure`, `approved_variant`.
- Inactive snapshots live in `data/projects/<id>/sequences/<sid>.json`. Each sequence also keeps its last render file (`sequences/<sid>.mp4`) plus its `render` dict, so switching back to a sequence that hasn't changed needs no re-render.
- `POST /api/projects/{id}/sequences` body `{"name"?: str, "from"?: sid}` duplicates `from` (default active) into a new sequence named `"Sequence NN"` (or the given name) and makes it active. Returns project.json.
- `POST /api/projects/{id}/sequences/{sid}/activate` saves the current EDL and render into the active snapshot, then loads the target. It re-renders only if the target has no render file. Returns project.json.
- `PATCH /api/projects/{id}/sequences/{sid}` body `{"name": str}` renames it.
- `DELETE /api/projects/{id}/sequences/{sid}` returns 400 if it's the last one. If it's active, the first remaining one is activated first.
- Exports record which sequence they came from: `settings.sequence: {"id", "name"}`.

## 4. Undo / redo (server-side, covers chat edits too)

- Each change that applies an EDL edit (PATCH, chat patch, approve variant, sequence switch does NOT count) pushes the previous EDL snapshot onto an undo stack and clears redo. Stored in `data/projects/<id>/history.json`, capped at 50, per sequence (history resets on sequence switch).
- `POST /api/projects/{id}/undo` and `/redo` restore the snapshot and re-render. Returns project.json. Returns 409 when there's nothing to undo or redo.
- project.json carries `can_undo: bool`, `can_redo: bool`, `undo_label: str|null` (a short description of what the undo reverts, like "music", "cut words", "captions", "chat edit").
- A name-only PATCH is not an undo step.

## 5. Web

- **Export workspace** (`web/src/tools/ExportPanel.tsx` and whatever it needs): a preset grid with an aspect thumbnail, label and an estimated size for each preset; multi-select; an advanced row (fit crop/blur where it applies, quality, fps); an "Export N" button. Then an export queue list: progress bar, status, size, stale flag, and Download, Show in Finder, Delete and Cancel actions. Keep the post caption and transcript copy box. Add caption file downloads (SRT, VTT) and a cover JPG download.
- **Render progress**: a thin progress bar plus percentage wherever the "rendering" status shows (player overlay and titlebar status), with a cancel button.
- **Sequences**: the timeline header's "Sequence 01" tab becomes a sequence switcher: list, new (duplicate), rename inline, delete, switch.
- **Undo/redo**: Cmd+Z and Cmd+Shift+Z (not when typing in an input), plus two icon buttons in the titlebar with a tooltip from `undo_label`.
- **Shortcuts sheet**: `?` opens a small overlay listing every keyboard shortcut (read them from Editor.tsx, Timeline.tsx and the rest).
- `web/src/mock.ts` must support all of the above, so `?mock` works without the server: fake export progress that advances over time, sequences, and undo.
- Follow `web/DESIGN.md` and the existing look: dark, sentence case, no gradients or AI slop, lucide icons at strokeWidth 1.5, the existing `.pill` / `.ib` / `.sec` / `.label` classes.
