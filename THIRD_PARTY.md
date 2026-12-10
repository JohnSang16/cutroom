# third party code

## openreel-video

Source: https://github.com/Augani/openreel-video. Rewritten in Python for cutroom; each adapted block carries the comment "adapted from openreel-video (MIT, Augani)".

- `server/caption_track.py` `GLIDES` (rise and blur caption entries): `packages/core/src/text/text-animation.ts`, `text-animation-presets.ts`
- `server/reframe.py` (face path smoothing): `packages/core/src/ai/subject-reframe.ts`
- `server/qc.py` (loudness and caption checks): `packages/core/src/audio/loudness/loudness-compliance.ts`, `packages/core/src/captions/caption-qc.ts`
- `web/src/MenuBar.tsx`, `web/src/menus.json` (menu bar layout): `apps/web/src/components/editor/EditorMenuBar.tsx`
- `web/src/tools/TextPresets.tsx` (text presets, saved styles), `QcPanel.tsx`, `MarkersPanel.tsx`, `MediaPanel.tsx`, `EffectsPanel.tsx` and `server/render.py` `EFFECTS`: `apps/web/src/components/editor/WorkspaceTextPanel.tsx`, `CaptionQcPanel.tsx`, `MarkersPanel.tsx`, `AssetsPanel.tsx`, `panels/EffectsTransitionsPanel.tsx` (layout and lists only, rewritten)

```
MIT License

Copyright (c) 2024-2026 Augustus Otu and Contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## ghost-editor

Source: https://github.com/kurbaitaev/ghost-editor (MIT, Copyright (c) 2026 kurbaitaev). Rewritten in Python for cutroom, with the comment "adapted from ghost-editor (MIT, kurbaitaev)".

- `server/broll_fetch.py` (Pexels and Mixkit originals, the Mixkit 2160p licence rule, Commons search, the manifest with look frames and a usable window): `scripts/broll_fetch.py`, `scripts/wikimedia_fetch.py`
- `server/pipeline.py` `BROLL_PER_MIN` (at most 3 cutaways a minute on a talking head): `references/broll.md`
