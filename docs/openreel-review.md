# openreel-video review (2026-12-05)

Source: https://github.com/Augani/openreel-video, a browser and Electron CapCut alternative in TypeScript (apps/web, apps/desktop, apps/image, apps/studio, packages/core). Read for talking head reel value only. Skipped on purpose: collab, cloud, marketplace, VST and native plugins, Blender, 3D, VR, surround, Dolby, broadcast caption formats (SCC, STL, CEA 608), OCIO and ACES, multicam.

**License: MIT.** Code can be copied into a commercial product as long as the copyright and permission notice ship with it. Every adapted block in cutroom carries `adapted from openreel-video (MIT, Augani)` and the full notice is in `THIRD_PARTY.md`. Add a row there for anything else ported.

Not repeated from `docs/oss-review.md`: clean voice, face framing, long to shorts, MCP, cover candidates, beat tempo (`recipe.py bpm` already does this), caption spring presets, taste ledger. openreel's versions of those were checked and are no better than what cutroom has or planned.

## ported (2026-12-05)

| item | openreel source | cutroom |
|---|---|---|
| rise and blur caption entries | `packages/core/src/text/text-animation.ts` (`rise`: slide 36 px, scale 0.88 to 1, blur 8 px, 0.65 s, ease out cubic), `text-animation-presets.ts` (`blur`: 10 px, 0.5 s) | `server/caption_track.py` `GLIDES`, `entry_curve(anim, fps, size)` returns `(scale, alpha, dy, blur)`, `_anim_frame` takes dy and blur. Distances scale with font size. Works for captions and titles (`anim_clip`). Not in the UI yet, see queued 3 |
| face path smoothing | `packages/core/src/ai/subject-reframe.ts` `smoothSubjectPath` (median of 3, dead zone, exponential ease with a time constant, slower/default/faster presets) | `server/reframe.py smooth_path`. Not wired yet, see queued 1 |
| loudness and caption QC | `packages/core/src/audio/loudness/loudness-compliance.ts`, `packages/core/src/captions/caption-qc.ts` | `server/qc.py`: `loudness(path)` runs ebur128 on the export, pass/fail vs -14 ±1 LUFS and -1 dBTP; `captions(cues)` flags flicker (< 0.25 s), reading speed (> 20 chars/s), overlaps, sub 2 frame gaps. Limits retuned for 2 to 3 word cues |

**Finding from the qc self check:** `loudnorm=I=-14:TP=-1` then AAC encode lands at about -0.8 dBTP, so the current render fails its own true peak target. Fix is `TP=-1.5` in `server/render.py` (queued 2, since render.py is off limits right now).

## ranked list (value for John's reels vs effort)

Value: H/M/L for talking head reels. Effort: S (under an hour), M (a session), L (more).

1. **Face follow export, smooth.** H / S. `subject-reframe.ts`. Today the 4:5 and 16:9 face exports jump between sample positions (`render.offset_expr` is a step function). Ported the smoother, needs the render.py hook (queued 1).
2. **Dialogue extent ducking.** H / S. `packages/core/src/audio/live-ducking.ts`: duck music by a fixed 12 dB over the span of dialogue, 300 ms attack and release, 200 ms hold, and merge gaps shorter than attack + release so word gaps don't pump. Cutroom uses `sidechaincompress` (render.py:499), which pumps between words. cutroom already knows exactly where words are, so the envelope is a `volume` filter with an `enable`/expression built from kept word ranges. render.py, queued 2.
3. **True peak and loudness check after export.** M / S. Ported as `qc.loudness`. Needs a hook (queued 4).
4. **Rise and blur caption presets.** M / S. Ported. UI list is in Inspector.tsx and api.ts (queued 3).
5. **Caption reading QC.** M / S. Ported as `qc.captions`. Hook in pipeline after `word_cues`, surface in the notes or a QA panel (queued 4).
6. **Transitions at cuts.** M / M. openreel `packages/core/src/video/transition-presets.ts`, `apps/web/src/services/transition-presets.ts` (a default transition applied at any cut, with a duration). For reels the only one worth having is a 0.2 s dissolve on jump cuts (oss-review item 22: 113 of 119 top reel transitions are hard cuts). In ffmpeg this is `xfade=transition=fade:duration=0.2:offset=...` between segment streams, which means render.py builds per segment streams instead of one trim/concat chain. render.py, queued 5.
7. **Clip fade envelopes.** M / S. `packages/core/src/audio/clip-fade-envelope.ts`, `transition-audio-fades.ts`: short audio fades at every edit point stop clicks at cuts. ffmpeg: `afade=t=in:d=0.01` / `afade=t=out` per kept segment, or `acrossfade=d=0.01` between them. cuts.py/render.py, queued 6.
8. **Text animation library.** L / M. `text-animation-presets.ts` has 25 presets (typewriter, slide, scale, blur, bounce, rotate, pop, flip, split, word by word, rise, drop, elastic, swing, zoom blur, cascade, wave, shake, glitch, rainbow). Cutroom already has pop, bounce, fade, karaoke and 4 letter animations; rise and blur were the only two that suit calm talking head captions. `drop` and `elastic` could join `GLIDES` later in a few lines each if a high energy style wants them; the rest are motion graphics.
9. **Keyboard map.** L / S. `apps/web/src/services/keyboard-shortcuts.ts` (1,584 lines, a rebindable registry). Cutroom already has space, J/K/L, arrows, I/O, G, ?, cmd+Z. Worth adding only `S` split at playhead, `M` marker, and shift+delete ripple delete, all of which need Timeline.tsx (queued 7). Rebinding is not worth it for one user.
10. **Saved looks and LUTs.** L / M. `packages/core/src/color/looks.ts`, `cube-lut.ts`. oss-review tier 3 item 14 already covers this: ffmpeg `lut3d=file.cube` on the video chain. Not needed until there is a look to save.
11. **Export presets.** L / S. `apps/web/src/services/quick-export-presets.ts`: H.264 at 12 Mbps "standard", 20 Mbps "high", 60 fps 25 Mbps. Cutroom's `video_mbps` and videotoolbox args are already per preset. Nothing to take.
12. **Highlight analyzer.** L / S. `packages/core/src/audio/highlight-analyzer.ts`: RMS, peak and words per second in 5 s windows. `shorts.py` already has Claude pick ranges from the transcript, which is better than an energy heuristic. Could feed the window stats to Claude as hints, low priority.
13. **Editing templates.** L / L. `packages/core/src/editing-templates/built-in-templates.ts`: progress bar, follow callout, letterbox, VHS, glitch. The progress bar is the only reel relevant one and oss-review already skips it (retention theater). Skip.
14. **Auto reframe engine, person segmentation, background removal.** skip. `packages/core/src/ai/*` uses an ONNX person matte in the browser. cutroom already has Apple Vision face boxes and `face.segment_matte`, which are faster on a Mac and need no model download.
15. **Noise reduction, DeepFilterNet enhance, spectral repair.** skip. `audio/noise-reduction.ts`, `audio/enhance/*` (DFN3 in a worker). `voice.py` already does the ffmpeg chain; DeepFilterNet was already considered in oss-review.
16. **Keyframes, bezier easing, motion paths.** skip for now. `packages/core/src/animation/*`. Cutroom's zoom and punch in moves are generated, not hand keyed, and the transcript first UI doesn't need a graph editor.

## queued (need a file another agent is changing)

1. **Wire `reframe.smooth_path` into the face export** (`server/render.py` ~line 692, fit `"face"`). Plan:
   - turn `faces` `[(t, box|None)]` into `reframe.smooth_path(faces, "default")`, giving `(t, cx, cy)`.
   - for each point, `crop_for((cx, cy, fw, fh), ...)` with the median face size, so only the center moves.
   - replace `offset_expr` (a step) with a linear interpolation expression: `lerp(t) = x_i + (x_{i+1} - x_i) * (t - t_i) / (t_{i+1} - t_i)` nested with `if(lt(t,t_{i+1}),...)`. ffmpeg's crop `x`/`y` are evaluated per frame, so this gives a smooth pan. Sample faces at 3 per second like openreel (`REFRAME_SAMPLE_FPS = 3`), cap about 240 points.
   - self check: crop x over time is monotonic for a face that moves once, and constant for one that jitters inside 0.07.
2. **Ducking and true peak** (`server/render.py` ~499 and ~518). Replace `sidechaincompress` with a `volume` expression on the music: `volume='if(between(t,a1,b1)+between(t,a2,b2)+...,0.251,1)':eval=frame` (0.251 = -12 dB) where the ranges are kept dialogue spans in output time, each widened by 0.3 s and merged when the gap is under 0.6 s (attack + release); ramp with a short linear term or chain `afade`s if the hard step clicks. Then set `loudnorm` `TP=-1.5` so the AAC output passes `qc.loudness`.
3. **Rise and blur in the UI.** Add `'rise' | 'blur'` to `CaptionAnim` in `web/src/api.ts` and to `ANIMS` in `web/src/Inspector.tsx`. Server already validates against `caption_track.ANIMATIONS`, so nothing else changes.
4. **QC hook.** After export in `app.py`, run `qc.loudness(out)` and store it on the export entry; run `qc.captions(cues)` where `pipeline.py` builds caption cues and add any issues as notes. Show a pass/fail chip on ExportPage (needs a field in `web/src/api.ts`).
5. **0.2 s dissolve on jump cuts** (`server/render.py`): per segment streams joined with `xfade` only where both sides are the same layout (a jump cut), hard cuts elsewhere. Needs an EDL flag per cut (`"transition": "dissolve"`), default off.
6. **10 ms audio fades at every cut** (`server/cuts.py` / `server/render.py`): `afade` in and out per kept audio segment before concat.
7. **Timeline keys** (`web/src/Timeline.tsx`): `S` split at playhead, `M` marker, shift+delete ripple delete.

## Left pane (2026-12-05)

Read from `apps/web/src/components/editor/EditorActionRail.tsx` (the icon rail), `AssetsPanel.tsx` (the switch that renders each section) and the panels it loads. Rail in source: Media, Audio, Text and captions, Effects, Transitions, Graphics, AI generate, Recipes, Markers, Media browser, Metadata, Comments, Versions, plus the Assistant chat toggle on top and the settings icon at the bottom.

| openreel panel | what it offers | cutroom |
|---|---|---|
| Assistant | agent chat that edits the timeline | already had it (Chat.tsx, `claude -p`). kept |
| Media: Project | bin of imported files, grid or list, search, sort, Video/Audio/Image filter, import, relink | **built**: Project media tab (`tools/MediaPanel.tsx`), All/Video/Audio/Images chips, holds the take, b-roll and music, Add media uploads to b-roll (images, video) or music (audio), insert at playhead or use as music |
| Media: Stock | Pexels/Pixabay style stock search | skipped, needs api keys, b-roll folder covers it |
| Media: Recordings | screen and camera recorder | skipped, John records on his phone |
| Audio: Music, Sound FX | library with preview, mood, waveform, add | already had (MusicPanel, SfxPanel). kept |
| Audio: Voiceover, Text to speech | record a voiceover, TTS | skipped, talking head reels have the voice already |
| Text: Text | add plain text, title presets (Bold title, Chapter one, Minimal, Breaking), lower thirds | **built**: Text presets (`tools/TextPresets.tsx`): headline pop, chapter rise, calm fade, punch word bounce, typed, soft focus blur, behind you, lower third rise. each lands at the playhead as a title with its animation, then the existing titles list |
| Text: Captions | caption style cards, translate | already had (StyleList, CaptionsPanel). moved under Text |
| Text: Transcript | transcript editing | already had (Transcript.tsx). also its own rail tab |
| Text: QC | caption reading speed, rows, durations, gaps | **built**: QC tab (`tools/QcPanel.tsx`) over `GET /api/projects/{id}/qc`, runs `qc.loudness(out.mp4)` and `qc.captions` on every new render, rows seek to the issue |
| Text: Saved styles | save a text style by name, reuse it | **built**: Saved styles tab, saves the current caption knobs by name in localStorage, click applies |
| Effects | 40 or so: pixelate, mirror, LUT warm, brightness, contrast, saturation, black and white, sepia, temperature, tint, hue, gaussian/motion/radial blur, sharpen, vignette, film grain, glow, chroma key, looks (cinematic punch, golden hour, retro grain, VHS ...) | **built**: Effects tab (`tools/EffectsPanel.tsx`), `segments[].effects` with blur, vignette, sharpen, black and white, warm, cool, film, ffmpeg filters in `render.EFFECTS`, applied to the selected clips or the clip under the playhead. saturation and temperature were already in Properties |
| Transitions | dissolves, wipes at cuts | skipped here, queued 5 above (0.2 s dissolve) |
| Graphics: Shapes, Overlays, Stickers, Brand, Templates | rectangle, rounded, circle, triangle, line, arrow, star, speech bubble, 3D meshes; overlay and sticker packs; brand kit | **skipped**: a shape overlay needs a new drawn layer in render.py's overlay chain plus a canvas preview and Properties, not cheap. a rectangle or arrow callout is the next thing to add if wanted (an `overlays[]` list drawn with ffmpeg `drawbox` and a PNG arrow) |
| Draw | freehand drawing on the frame | skipped |
| AI generate, Recipes | image and video generation, saved multi step edits | skipped; cutroom's auto edit and Study a reel recipes cover recipes |
| Markers | add at playhead, rename, colors, filter, export | **built**: M or Clip > Add marker, Markers tab (`tools/MarkersPanel.tsx`, rename, jump, delete), green ticks on the timeline ruler, `p.markers` (PATCH, no re-render). colors and export skipped |
| Media browser | browse a folder or card | skipped, the Import page already browses disks |
| Metadata, Comments, Versions | clip metadata, collab comments, named snapshots | skipped; notes and sequences cover comments and versions |
| Settings (bottom icon) | project resolution, frame rate, aspect, sample rate, background; shortcuts; account | already had as Sequence settings. now also in the menu bar |

Menu bar: `web/src/menus.json` drives both the in-page bar (`MenuBar.tsx`, browser only) and the native macOS menu (`server/desktop.py`, pywebview 6.2 `webview.start(menu=...)`; our Edit and View items merge into pywebview's default Edit and View menus). Sequence has Sequence settings…, New sequence (duplicate), Render, Add edit at playhead (⇧⌘K), Punch ins on or off. No snap toggle: cutroom's timeline has no snapping.
