# open source review: what cutroom could add (2026-12-04)

Looked at: 0xsline/OpenChatCut (agent-native editor, Remotion + Electron, AGPL), OpenCut-app/OpenCut (CapCut alternative), mutonby/openshorts and Anil-matcha/AI-Youtube-Shorts-Generator (long video to shorts with face tracking), WyattBlue/auto-editor (silence cutting), mifi/lossless-cut.

**License:** OpenChatCut is AGPL. Borrow ideas only, copy no code, since cutroom may ship as a product.

## what cutroom already has that they mostly don't

Retake and false start detection, hook variants, a retention/structure pass against a rubric, a script coach linked to the take, sfx auto placement with a priority cap, a split layout template, a reel study tool and a notes-to-Claude loop. As of v2 it also has exports, sequences, undo and render progress. The edge is reel-specific judgment. Don't trade it for a generic timeline.

## tier 1: build next (biggest wins for talking head reels)

1. **Active word captions.** The current word highlighted in a 2 to 3 word cue (the CapCut/Submagic look). OpenChatCut and every shorts generator have it. Render the whole caption track once as a single alpha video (PNG sequence -> prores 4444 or qtrle) and overlay one stream, instead of one ffmpeg overlay per cue. That also makes renders faster on caption-heavy reels.
2. **Clean voice toggle.** OpenChatCut uses DeepFilterNet. The cheap version is a pure ffmpeg chain (highpass, afftdn, a gentle compressor, de-ess) before loudnorm, with no new dependencies. Phone audio is the most common quality gap.
3. **Face-aware framing.** OpenChatCut has face-safe zones and subject reframe; openshorts has face tracking. Detect the face per segment (Apple Vision through pyobjc, already on macOS) and use it to:
   - replace the fixed `FACE_BIAS = 0.3` in the split layout crop
   - follow the subject in 4:5 and 16:9 exports, instead of a center crop or blur
   - move captions out of the face box
4. **Long video to shorts.** One long recording (Progsu talk, LC mock interview stream, livestream) becomes N standalone reels. Claude picks ranges that stand alone (hook, payoff, why), and each candidate becomes a **sequence**, which v2 just made possible. Rules worth borrowing from OpenChatCut's skill: cut on complete semantic units, don't pad weak clips to hit a count, no title that misleads.
5. **cutroom MCP server.** A thin MCP wrapper over the existing REST API: list/create projects, read the EDL, patch, render, export. Claude Code, the CMO agent or the daily agent could then make and revise reels directly. OpenChatCut's whole pitch is agents sharing the editor's tools.

## tier 2: good, after tier 1

6. **Cover candidates.** Score real frames (face size, eyes open, sharpness), offer 3 frames x 3 short title options, with a mobile readability check. OpenChatCut's thumbnail rule is worth keeping: real frames only, 2 to 5 words.
7. **Format presets from the content playbook.** Day N log, Receipts, Explained, Rebuttal: each sets the script template, layout cadence, caption style and music mood. This extends `styles/*.md`, like OpenChatCut's user-editable skills.
8. **Beat-synced montage.** Photos and b-roll cut to the music's beats, for the weekly photo dump reel. Onset detection with numpy on decoded audio, no new dependency.
9. **Timeline basics.** Markers, split at the playhead, trim handles on segments. Everyone has them; cutroom is transcript-first, so keep it minimal.
10. **Proposal preview for notes.** Show what a chat note will change ("music 12% -> 8%, cut 3 words") with apply/discard before rendering. Undo already covers mistakes, so this is about trust.
11. **FCPXML export.** Hand a cut to Final Cut, Premiere or Resolve for manual polish.

## tier 3: later, or only if needed

12. **Scheduled publishing.** OpenChatCut uses Upload-Post, a paid service; the Instagram Graph API needs a creator account linked to a Facebook page. Keep the approve tap.
13. **Caption translation** as export variants.
14. **Color looks** (ffmpeg `lut3d` with .cube files, or `eq`).
15. **In-app voiceover recording** for b-roll reels.

## skip

- Remotion/WebGL motion graphics, shaders and effects: heavy (headless Chromium), and not what this content needs.
- AI image and video generation: fake footage breaks the underdog and real-receipts positioning.
- An Electron rewrite or a plugin marketplace: pywebview works fine.
