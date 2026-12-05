# sound effects rubric

loaded by chat (and the structure pass for ding/puff). edit freely, it is read fresh on every call.
files live in `data/sfx/<category>/<name>.wav`. names below are the starter set from `server/sfx_seed.py`.
the main sounds (whoosh, riser, click, impact, ding) were cut from the reference reels with demucs plus onset detection, with extra variants whoosh-2, whoosh-3, impact-2, riser-2, click-2, ding-2. register is a Mixkit coin chime. every file's reel and timestamp is in `data/sfx/SOURCES.md`; `<name>-stock.wav` are the earlier clean Mixkit versions. `sfx_seed.py` only synthesizes a fallback when a file is missing and never overwrites a file listed in SOURCES.md.
the reel cuts were classified from the signal (attack, decay, spectrum), not by ear, so audition them and swap a variant in if one sounds off. lengths: whoosh 1.3s, riser 0.88s (THE riser from an sfx showcase reel, it builds to its loudest point on its last frame, so it ends exactly on the cut; the old 2.9s Mixkit riser is now `riser-mixkit`), click 0.17s, impact 1.3s (keep it soft under a hook), ding 0.9s, register 1.4s.

## from a creator reel (verbatim)
- "Use whoosh to zoom in or out."
- "Use riser to build tension."
- "Use click and an impact for pop-ups."
- "Use ding for correct answer."
- "Use register when talking about money."
- "Use camera shutter for transitions."
- "Use puff to wake up the audience."

## categories (from another creator reel)
- meme: vine boom, bruh, huh. user drop-ins only, put them in `data/sfx/meme/`.
- transition: riser swoosh, whoosh cinematic, glitch, flashback, camera shutter, camera flash.
- suspense: whoosh bright, riser hit, riser hole, riser impact, cinematic riser, metallic riser.

starter names per category: transition = whoosh, shutter. suspense = riser. popup = click, impact.
reward = ding. money = register. wake = puff.

## density and levels (measured rules, docs/oss-review.md round 2)
- 0.4 to 0.9 audible hits per 10s, at least 2s apart, at most 3 per 30s. fewer is better than more.
- no sound on a plain cut or zoom. whoosh only on a layout switch or a real transition (graphics, not cuts).
- never over speech peaks: land on cuts, pauses and headline starts, not on top of the loudest word.
- levels are relative to this speaker's voice, not absolute: ui 14 dB under, whoosh 12, reward 12, riser 10, impact 8, meme 3. auto placement sets `gain_db` from each file's measured loudness (`lufs` in GET /api/sfx) to hit that. music sits about 20 dB under. the final mix is normalized to -14 LUFS, -1 dBTP.
- the loudest moment of the sound lands one frame after its picture event (a riser's peak one frame after the rehook starts), so `at` = event + 1 frame - the file's peak offset.
- rotate 2 or 3 variants per sound (whoosh, whoosh-cinematic, ...) so a row of hits never repeats one sample.
- a creator's real review note: "This boom hits a little too hard under the hook", fixed with a 4 dB cut. keep hook sfx soft.
- a before and after reveal is a real transition: land the impact (or the music's beat drop) exactly on the cut to the after state. creator template: "Sync the cut to a beat drop, trending sound, or snap/clap."
- auto placement priority when two compete: impact > riser > register > ding > puff > whoosh.

## meme sounds (ours)
drop real clips into `data/sfx/meme/<name>.wav`. the seed never writes there and never overwrites a file.
- vine-boom: right after a punchline or a bold or shocking line, landing on the pause. pair it with a punch-in zoom.
- bruh: after an obvious fail or dumb mistake.
- huh: confusion, or a weird or surprising fact.
- roblox-oof: a small failure, or a self-own.
- bonk: a self-correction or "stop it" moment.
- taco-bell: an absurd dramatic reveal (the same job as vine-boom, sillier).
- ahh: panic or shock.
- core: unknown, so only use it when the user asks.

rules:
- none on educational, emotional, deep or storytelling reels (top educational creators use zero).
- comedy or casual reels: at most 2 (1 to 3 per minute), never the same one twice, only on a punchline.
- place it in the 0.1s gap after the line, never over speech.
- never auto placed by the deterministic pass. only claude (structure pass or chat) or the user adds them.

## sfx showcase reel sounds (2026-12-05)
cut from four creator reels that demo each sound alone with an on screen label (reel and timestamp per file in
`data/sfx/SOURCES.md`). `ui/` is a new category: keyboard, typing and clicks, mostly for text animations
(`docs/text-animations.md` has the four reel text animations and the sound paired with each).

the creators' rules:
- riser before a cut builds tension, ending exactly on the cut. impact on the cut.
- whoosh when anything moves (a zoom in or out, a slide, a layout switch).
- camera shutter on a light leak or film burn transition.
- keyboard: one click per word of on screen text, landing on the frame the word appears.
- pop or click for popups (a card, a sticker, a stat appearing).
- magic reveal for big reveals.

per sound:
- suspense/riser: THE main riser, 0.88s pulsing tonal build that peaks on its last frame. at = cut - 0.88.
- suspense/riser-2: 1.65s smooth tonal swell, a longer calmer build. suspense/metallic-riser-2: 1.61s metallic build.
- popup/impact-2: 1.6s deep boom with a long rumble, land it on the cut right after a riser.
- popup/explosion: 2s explosion, only for a huge moment, much heavier than impact.
- transition/whoosh-2 (0.57s, soft and full), whoosh-3 (0.21s, short, made for zooms), swish-whoosh (0.32s, airy): something moving.
- transition/camera-shutter-2 (0.52s, two part click), camera-shutter-3 (0.11s, one snap), camera (0.15s): light leak or film burn transitions, photo moments.
- transition/glitch-2 (0.75s, three bursts), glitch-3 (1.45s continuous stutter): glitch transitions, glitch-3 under a Flicker text animation.
- ui/keyboard: Apple keyboard, 8 strokes over 1.9s. for typed on text use ui/key-1 to key-8 (single 30ms strokes), one per word, rotating so it never sounds looped.
- ui/typing: 2s of fast typing, under a long typed line. ui/apple-phone-typing: 0.69s phone keyboard ticks, one tick per glyph change of a Random Typewriter animation.
- ui/click-2 (single), ui/click-3 and ui/mouse-click (double clicks): a cursor click, a button press, a tap on a ui popup.
- ui/gear: 0.55s ratchet ticks, a dial or setting turning, a counter rolling.
- ui/grip: 0.61s rubbery squeeze, pairs with a Squeeze text animation.
- ui/monitor-character-display: 0.64s, 6 digital beeps, one per letter of a Stretch In text animation.
- popup/pop, popup/pop-2: tiny bubble pops (0.05s) for popups, emoji or stickers appearing.
- reward/magic-reveal: 0.79s sparkle shimmer for big reveals (the after shot, the answer, the product).
- reward/culin: 0.43s two tone bell ding (CapCut "Culin"), same job as ding.
- money/cash-register: 0.81s cash register with coins when talking about money, a sharper cha-ching than register.
