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

## round 2 (razvanpb carousel, 2026-12-05)

Read in full or in part: kurbaitaev/ghost-editor (README, SKILL.md, reference study script and prompt, sound docs, caption docs), AgriciDaniel/claude-shorts (caption styles, scoring rubric, snap and reframe scripts), heygen-com/hyperframes (captions, sound, reverse-any-video skills), kajisho5/ffmpeg-skill (README tool table, caption.py, scenes.py notes). Skimmed: iart-ai/motion-skills (it is only an index of 19 pack repos; I read the tiktok-video-skills caption pack, not the kinetic type pack) and zhuyansen/awesome-claude-video-skills (a list, not code). Found through that list: kmilo93sd/agent-video-editor.

**Licenses (can code be copied into a commercial product?):**
- ghost-editor: MIT code, copyable with the notice. Its 27 CC0 reaction sounds ship in the repo and are safe. Its Mixkit sfx and music are NOT redistributable (listed by id, downloaded per user), and music may not be registered with Content ID. Demo clips: watch only.
- claude-shorts: MIT code. Bundled fonts (Bangers, Montserrat, Inter) are SIL OFL, fine to ship.
- hyperframes: Apache 2.0, copyable with notice and a NOTICE file. Its Studio app, cloud render and the Reverse feature are paid HeyGen services (Reverse also re-shoots people with HeyGen), so ideas only for those.
- ffmpeg-skill: MIT, copyable. Small modules (OTIO/FCPXML writer, beat detection, safe zone table) are realistic to lift.
- motion-skills and its packs: MIT. Awesome list: CC0 list text only.
- agent-video-editor: MIT code, 128 CC0 sounds (113 sfx, 15 music, from Kenney and OpenGameArt, each reviewed). The only commercial safe sound library found.

### what is new vs round 1 (tier 1, build next)

16. **Study tool v2: measure the edit, then ask Claude.** Today `server/study.py` samples a frame every 3 s and asks Claude. That misses the things the user wants copied. ghost-editor's `reference_study` prompt is worth taking nearly whole: a table with one row per event (start to end at 0.1 s, layer, what is visible, how it animates in, how it exits, sfx heard, speaker framing and any punch in), then a captions system block, a palette and type block, and a "mapping" step that says which of our beats each thing is. Mark guesses as est. and verify against frames (its own note: Gemini called light lowercase captions ExtraBold). Add measurements first so Claude does not guess timing:
    - cut times: ffmpeg `select='gt(scene,0.3)'` or `scdet`, plus punch ins inside one take (a face box or frame difference scale jump with no scene change; hyperframes `measure cuts` exists because scene score misses these). Write times as frame divided by fps, rounded down.
    - read consecutive frames a few frames either side of each change, not a sheet every 3 s. That is how hyperframes finds enter direction, blurs and one frame flashes.
    - ffmpeg-skill `scenes.py` ideas: audio peaks per second, beat grid and tempo, shots classed static, pan or motion by optical flow, speech vs music ratio.
    - output a `recipe.json` (cuts, zoom moves with scale and time, caption style, sfx list with role and time, music mood, tempo, level vs voice) that cutroom can apply to a new take, not only a vault note.
17. **Copy the sfx and music of a reference (nobody extracts it, so build the cheap version).** None of the five repos pull sfx out of a reference video; they only have Gemini describe it. Cheap route: run whisper word times on the reference, take audio onsets (spectral flux, high band) that fall in pauses or between words, drop the ones that sit on a word, and call the rest sfx hits. Classify each by role (ui, whoosh, impact, meme) from length and spectrum, then pick our nearest kit sound by role. Do not try to separate the music stem for reuse, just measure tempo, loudness under the voice and mood, then pick from the licensed library. Rules to take from ghost-editor and hyperframes:
    - level each hit relative to this speaker's measured voice peak, not absolute: ui 14 dB under, whoosh 12, impact 8, meme 3 (ghost-editor). hyperframes says 3 to 6 dB over the bed.
    - land the sound peak one frame after its picture event (hyperframes). Most files peak after their start, so measure the peak offset per sample once.
    - density from their calibration of top reels: audible sfx 0.4 to 0.9 per 10 s on graphics, not on cuts. Meme sounds 1 to 3 per minute, never the same one twice, never on top of a word, give it a pause.
    - round robin 2 or 3 variants per role so a row of hits never repeats one sample.
    - music: bed around 0.14 of the voice, ducks under every spoken line (ffmpeg-skill has sidechain ducking flags in `audio.py`), enter at the track's strongest bar, short fade at the end.
18. **Safe sound library.** Cutroom's `sfx_seed.py` should get its sources checked against this: take the 128 CC0 files from agent-video-editor (with its LUFS catalog and its search that computes how loud a sound sits under your voice) and ghost-editor's 27 CC0 reaction sounds (vine style booms, record scratch, crickets, gong, oof). Both are legal to ship. Do not bundle Mixkit or YouTube rips if cutroom becomes a product; ghost-editor itself says the rips are fine on IG and TikTok but a Content ID risk on YouTube.
19. **Caption animation presets worth porting to Pillow frames.** Cutroom has the active word as one alpha track; these are the looks to add as presets (all are just per frame transforms, no Chromium):
    - Bold (claude-shorts): 2 to 3 words per page, uppercase Montserrat, white with yellow active word, 3 px black outline, spring pop in (mass 1, damping 12, stiffness 200, scale 0 to about 1.05 to 1).
    - Bounce: 1 to 2 words, Bangers, scale 0.7 to about 1.2 to 1 (damping 8, stiffness 180), a new colour each page from a fixed six colour cycle, 4 px outline. For reactions and high energy.
    - Clean: 3 to 5 words, mixed case, soft shadow, 200 ms fade, active word only a slight grey shift. For calm talks.
    - Active word scaled to about 112 percent and emboldened, with past and upcoming words in different colours (ffmpeg-skill `--karaoke-style word`), and the sweep fill version (ghost-editor and remotion-captions-kit: a clip rect that grows with word progress).
    - Spring in pure Python is the closed form damped oscillator per frame, so no Remotion. Compute the scale curve once per preset and reuse it for every word.
    - Highlight box that sweeps behind the keyword (marker band) and tilted pill tags for the keyword (ghost-editor `editorial`, `caption news`). One keyword per caption, never more.
20. **Words behind the speaker.** Hyperframes' drop, rail, embed model plus ghost-editor `pop` (giant display word behind the person, 2 to 4 biggest words of the reel) is the one caption trick in this round that looks expensive. It needs a person matte per frame. On macOS Vision has person segmentation through pyobjc, same route as the face work already planned, so no new dependency. Keep it scarce: at most one embed per beat, never two on screen, spaced a beat apart, the verbatim rail stays at the bottom. Needs a cutout alpha encode like the caption track.

### tier 2: good, after tier 1

21. **Taste ledger.** ghost-editor `taste.py` stores the user's corrections as rules ("too many zooms", ban this sfx, captions size 50) and measures future reels against them with numeric metrics (punch_ins max 2, cut_zoom_share, sfx_on_cuts). The notes to Claude loop already exists; this makes a correction stick across reels. Keep the user's own words next to each rule.
22. **Edit calibration numbers.** From ghost-editor's audit of 6 top reels: 113 of 119 transitions were hard cuts, median shot about 3 s, B roll 20 to 35 percent of runtime, at most 3 comic punch ins per reel, hide jump cuts with a 0.2 s dissolve or a shot size change instead of a zoom on every cut. Use them as defaults for the structure pass and as the numbers the Study tool reports for a reference.
23. **Pre render self check.** ghost-editor and ffmpeg-skill both end with a measurement pass: caption layout zones (below the chin, else above the head, else shrink to 70 percent), first 1.5 s check, sfx hit levels vs voice, A/V length match, black or frozen frame check (`check --content`), loudness. Add as a QA panel after render. Also its approval page: a contact sheet with one frame at every cut before the long render.
24. **Caption safe area rule conflict.** claude-shorts puts captions 350 px from the bottom of 1920, hyperframes says the caption bottom edge at least 672 px from the bottom (the lowest every 9:16 safe area allows), ghost-editor places by chin position and platform. Pick the chin based rule once face framing lands, with the 672 px number as the floor.
25. **Long to shorts scoring.** claude-shorts rubric is a usable default for Claude's candidate picker: hook 0.30, standalone coherence 0.25, emotion 0.20, value density 0.15, payoff 0.10, drop anything under 60, 8 to 12 candidates per 30 to 60 min video, 15 to 55 s with a peak at 25 to 40, at least 2 min apart, no segments that say "as I said earlier". Its hook archetype table (contrarian, curiosity gap, value promise, pattern interrupt) is a good checklist for hook variants. Its boundary snapping (never cut mid word, extend to sentence end within 3 s, pad after the last word, use silencedetect) is a few lines; compare with what `shorts.py` does now.
26. **Caption hygiene from hyperframes.** Start the first caption 0.1 to 0.3 s in, a caption at exactly 0 s looks pre existing. Drop whisper words that start inside a final silence (it invents "Thank you."). One group visible at a time, hard kill after exit. Match transcript words to caption words by position, not text. 2 to 3 words for high energy, 3 to 5 conversational.
27. **ffmpeg-skill ideas by tool.** `cut --snap beats` (cuts land on a measured beat, refuses when no pulse), `silence --speech-aware` (keep breaths inside a sentence, cut only at sentence pauses), `look --safe NAME` (shade the zones a platform's UI covers on a preview frame), `render --export-timeline` for FCPXML, XMEML and OTIO (this is round 1 item 11, and a ready reference), `speedramp` and `freeze` for emphasis beats. Its tool contract fields (`role`, `requires_visual_verification`, `supports_dry_run`) are a good shape for the cutroom MCP tool descriptions.

### skip

- hyperframes as a renderer or its Reverse feature: headless Chrome again (the awesome list notes it took 23.5 minutes on a 15 second brief), and Reverse is paid and re shoots people. Take its checklist only.
- claude-shorts Remotion pipeline, hook overlay and progress bar: Remotion is already on the skip list.
- ghost-editor's 19 named styles, Gemini B roll check, ElevenLabs narrator and stock B roll fetching: too heavy, and fake or stock footage breaks the real receipts positioning.
- motion-skills general motion packs (explainers, charts, 3D): not talking head. The kinetic type pack was not read, so check it only if a kinetic caption style is wanted later.
- Bookmark only, not read: soundza/soundkit (CC0 sounds for Remotion), IskakovDamir/apple-motion (builds from frame accurate measurements of reference videos, matches item 16 in spirit).
