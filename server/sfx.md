# sound effects rubric

loaded by chat (and the structure pass for ding/puff). edit freely, it is read fresh on every call.
files live in `data/sfx/<category>/<name>.wav`. names below are the starter set from `server/sfx_seed.py`.
the main sounds (whoosh, riser, click, impact, ding) were cut from the reference reels with demucs plus onset detection, with extra variants whoosh-2, whoosh-3, impact-2, riser-2, click-2, ding-2. register is a Mixkit coin chime. every file's reel and timestamp is in `data/sfx/SOURCES.md`; `<name>-stock.wav` are the earlier clean Mixkit versions. `sfx_seed.py` only synthesizes a fallback when a file is missing and never overwrites a file listed in SOURCES.md.
the reel cuts were classified from the signal (attack, decay, spectrum), not by ear, so audition them and swap a variant in if one sounds off. lengths: whoosh 1.3s, riser 2.9s (the hit lands about 2.4s in), click 0.17s, impact 1.3s (keep it soft under a hook), ding 0.9s, register 1.4s.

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
