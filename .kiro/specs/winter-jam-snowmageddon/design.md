# Design Document — Monsterloom · Snowmageddon

## Overview

[Requirements](requirements.md) define acceptance. [Tasks](tasks.md) order the work. This is a proposal for the next implementation session. Names under src/winter are proposed. Lower tiers use only enabled rows in the release manifest. “All” in a content table means all rows enabled for that build.

The central action is to lead enemies into a rolling snowball, collect the remains and grow a body that can turn the next avalanche into a weapon. The first decision changes the player's outline. The first avalanche teaches a repeatable tactic. The first boss tests it.

## D01 · Architecture and ownership · R03 R26 R27

| Existing surface | Responsibility to preserve | Proposed seam |
|---|---|---|
| src/scenes/TitleScene.ts, src/game/Session.ts | Classic, rooms, duels, daily, links, prepareMleeRun | Route winter before Classic startup. Own a separate WinterSession, never replace the shared readonly sim or change its bonuses. |
| src/sim/Sim.ts, RunState.ts, SimContext.ts | Fixed 1/60s loop, finite checks, context, pools | Compose a WinterRun with a fresh core state and winter sidecar. Reuse pure functions where compatible. Keep Classic system order and snapshot schema unchanged. |
| src/data/balance.ts, stages.ts, bodyParts.ts, mutations.ts | Existing nine-minute balance and validation | Immutable winter tables under src/winter/data. Validate 300s, five levels, catalog and caps separately. Never mutate GAME_CONFIG, lower Classic limits or cast incompatible abilities into its registry. |
| src/sim/systems, abilities, behaviours, upgrades | Movement, spatial queries, collisions and pickups | Reuse compatible primitives via narrow adapters. Winter owns clock outcome, spawns, boss, ability registry, energy offers, credit and chains. No Classic Blood Moon, Frenzy, token menus, swarms or dawn boss running in parallel. |
| src/render, src/juice, src/scenes | InputAdapter, PlayerRenderer patterns, textures, TelegraphRenderer, ParticlePool, QualityScaler, AudioManager | Winter scenes consume immutable snapshots and cue batches. Reuse controls and render helpers when safe. Register winter keys once and clean up instance resources on shutdown. |
| src/platform, src/meta | PlatformService and existing state | A separate winter results consumer. No direct SDK import, global achievements, Bones write, daily claim or Classic score fallback. |

Keep src/winter/core pure TypeScript. No scene, DOM, SDK, src/ai, MLEE data or server imports. Verify transitive imports before sharing utilities. If current core initialization supplies an inert disabled RunConfig by default, leave it inert. If a helper requires a model, AI hook or mutable singleton, use a winter-owned pure equivalent. Check isolation against both the current worktree and the last compatible Classic baseline. Do not depend on uncommitted AI symbols, change Classic's run-mode union to force winter through it, or require an MLEE merge.

Route title → winter loading → playing ↔ paused/choice → result → fresh retry or title. Daily and invite are winter submodes only. Retry discards the old run, uses a fresh seed in normal play, retains challenge seed in practice and never reclaims a ranked attempt. Ignore late callbacks by session generation. Boot failure returns to a functional title.

## D02 · Data models and step contract · R03 R05 R13 R25 R26

- Run header holds rulesVersion, content manifest hash, unsigned 32-bit seed, submode, policyVersion and fixed arena view. Lock simulation to 720×1560 world units centred on the player. Present via contained scaling with decorative margins. Wide screens grant no extra sight or spawn density. HUD uses safe-area coordinates.
- Store tick, terminal result, pause reasons, player pose, HP, invulnerability expiry, energy, pending offers, installed parts, learned recipes, preview expiries, combo, director timers, boss stage, entity pools, spawn serials, hazards, terrain, drifts, status sources, credit ledger and pending chains. Entity references use slot plus generation. Recycled slots cannot inherit effects.
- Input is a normalized direction quantized to signed integers ±1024 before recording. Normalize diagonal length to at most one. Record offer ID, selected index and ordered pause/resume commands at the frozen tick. Only accepted choices affect state. Reject stale selections. On blur clear held input, freeze accumulator, require resume and restore any pending menu first.
- Derive independent seeded streams from a stable UTF-8 hash (FNV-1a 32-bit with integer multiplication) of version, seed and label separated by slashes. Labels are spawn, drops, offers, events, lanes, bosses and secrets. Use the project's tested seeded generator with documented nonzero fallback. Sort by numeric spawn serial before random indexing. No cosmetic draws on gameplay streams. Snapshot stream states or draw counts. Store versioned expected first draws.
- Tick 0 stages the entrance. Each active step consumes input, expires modifiers, evaluates due beats and locked schedules, moves player and entities, builds spatial queries, applies separation and merges, updates weapons and swept hazards, queues hits, resolves deaths and credit, applies surviving contact, collects drops and resolves end conditions, then exposes offers and render cues. Recheck positions after movement. Contacts resolve by time of impact, source priority then serial. No mutation of a pool during iteration.
- HP ≤ 0 wins a tie over victory, then final boss kill, then dawn at tick 18000. Freeze score before menus. Once terminal, ignore further hits, offers and writes. Emit one result. Otherwise open at most one menu at a time. Timers use absolute active ticks, inclusive start and exclusive end. Round seconds to nearest tick. Presentation interpolates only. Never skip gameplay steps to catch up after backgrounding.
- Emit immutable facts with tick, sequence, kind, source, target, world position, old/new form, cause, expiry and magnitude as applicable. Separate reliable warnings, transitions, choices and outcomes from discardable impacts. Reconstruct sustained effects from state on reattach. A renderer never acknowledges a hit to make it count.

## D03 · The first minute · R02 R04 R05 R06 R08 R16

Base player HP 100, speed 220 units/s, hurt radius 18, post-hit grace 30 ticks, spawn grace 90 ticks, pickup 170, magnet speed 420. Shoot on tick zero and every 27 ticks. Three 12-damage globs, angles −10°, 0°, +10°, range 420, speed 360, radius 8. Target nearest in range, tie by serial, else last facing (start right). One glob can hit once. Opening imps have exactly 10 HP. Freeze the five target positions relative to spawn only at creation. Moving remains useful.

| Active time | Gameplay and guarantee | What the player sees and hears |
|---|---|---|
| 0–3 | Spawn five imps at radius 280 every 72° starting east. Stage them before first aim. Leave gaps. No loading overlay after movement begins. | Snow cap splits from within, two eyes blink, body springs up in 220ms, fans of turquoise spit leave three tracks. First hit dents then fractures the target. One “Drag to move” hint fades on input. |
| 3–8 | Feed one regular every 90 ticks alternating imp and packed shambler, outside playable view. At 5s a harmless ridge crosses toward a marked drift. Bank early XP. | Orbs curve home with an ascending chime. Ridge pushes powder sideways and briefly shows blinking eyes. Energy pips fill even if the offer is held. |
| 8–12 | Release first offer at six energy from 8s. At 11s pull reachable drops in. At 12s grant only missing energy as a visible snow cache. Force Maw, Eye and Wings in seeded order. | Cards show animated before/after and the next attack. Choice grows a visible part within 400ms. No immediate second menu. |
| 12–18 | At 12s stage six fragile chasers up-lane and introduce one tunneller off-lane. At 13s lock one vertical lane through chasers with player near its edge. At 15s Avalanche enters from above, contact harmless to player on this teaching pass, crushes enemies normally. | Snow falls from top border, arrow strip and rumble. “Lure them into its path.” Show a flattening silhouette and a trail of energy. Display a shield on a glancing tutorial hit. |
| 18–25 | At 18s warn, at 20s deploy 12 imps in a broken ring at radius 310 with a 100° opening facing current travel. At 21–24s release second offer with partner guaranteed and two alternatives. At 24s fill any shortfall. | Circular tracks leave an open gate. One partner card animates the combined silhouette. Second pickup visibly attaches before the fusion. |
| 25–30 | At 25s fuse the chosen pair. If none qualifies, borrow the matching first-part fusion for 6s. Offer a valid target or a harmless snow effigy. At 28s the first eligible remaining shambler gains an elite crest, otherwise spawn one at safe distance. | First D10 hero sequence, no input lock. “Borrowed” and countdown on temporary form. Elite's crown unfolds with a distinct two-note warning. |
| 30–40 | At 31s place guaranteed gold-seamed drift 150 ahead of movement, clamped to playfield. Proximity or hits open it. If missed, at 37s it waddles into view and opens at 38s. Resume normal offers at 32s. | Muffled chirp, tail peeks out, snow peels away and a warm pulse draws loot. A missed encounter still shows the reveal. |
| 40–50 | Warn at 40s and 43s. Glacier then Avalanche enter at 42s and 45s with a common safe lane. Stage two clusters of four imps along tracks. Glacier freezes survivors, next impact shatters. If targets died, break ice props instead. | Forked crystal chevrons precede round tread marks. Ice spreads from feet, a delayed crack travels across frozen bodies, then shards jump to neighbours. |
| 50–60 | Reduce regular traffic to 25%. At 52s a shadow follows below the snow. At 56s lock a cracked circle away from player, push regulars out. At 60s spawn the Rimejaw miniboss with first tell. | Low crunch, three widening cracks, snow dome lifts, jaw breaks through, boss health appears. No damaging eruption underfoot. |

The first two gates consume 6 and 8 energy respectively. Preserve overflow even if both costs are surpassed. After gate two, next cost for k prior ordinary choices is min(32, 10 + 2k). At least 4 active seconds between ordinary menus. Hold through a locked impact until 0.5s clear. Tutorial offers take priority. Stop simulation and warning sound together. No menu animation consumes warning time. A run with no movement still gets caches. Never auto-select for a human.

## D04 · Snowballs, discoveries and terrain · R07 R08 R12 R14

Schedule a regular pass every 24–30s from 75s when safe, from top initially, then alternating top and diagonal. Director exclusions supersede cadence. Fold adjacent avalanche events into a single pass. An edge arrow, striped ground band covering the swept diameter and shrinking ticks show the trajectory for at least 2s. Lock in world space. Project offscreen threats to the nearest visible edge. Remove trailing colliders once out of the arena plus diameter or after 9s.

Expand all hazards by hurt radius + 12. Sample walkable positions on a 24-unit grid at 0.1s intervals through impact, including walls, slow and boss zones. Confirm a continuous path from current position with 0.35s reaction allowance, speed limited to the lowest available speed and at least a 96-unit clear corridor. Include waiting and diagonal movement within speed budget, sweep between samples. If blocked, mirror lane, narrow pattern by removing last lane, delay 1s up to twice, then substitute harmless powder. Tutorial uses guaranteed spaced lanes and can move tracks to the outer edges. Never retarget after commitment. Cancel newly conflicting danger first.

| Variant · radius / speed | Motion, cue and payoff | Contact and counter |
|---|---|---|
| Avalanche · 72 / 420 | Packed bands, tumbling stones, deep drum. Straight crush, trough and two powder wakes. | 120 enemy damage, 12 player. Bait across packs or sidestep. |
| Glacier · 60 / 360 | Faceted crown, high scrape. Leaves 80-wide glass strip for 3s. | 24 enemy plus freeze 1.5s, 8 player. Strip slows enemies 35%. Player slides visually, retains steering. |
| Golden · 48 / 300 | Star cutouts and bells. No hostile band. | Touch or three hits breaks into six energy and 10 heal. Auto-bursts at exit with drops at last visible point. |
| Explosive · 66 / 350 | Pulsing seams and three audible clicks. Stop at marked point, show fan 1.5s, then split. | 60/10 parent, three radius-24 children at ±30° and centre, 300 speed, 32/5 for 2s. No grandchildren. |
| Toxic · 54 / 340 | Dripping holes and dotted trail. Three bubbling pools at 0.7s spacing. | 48/8 impact. Pools radius 54 last 3s, 1s warning then 8/3 per 0.5s. Overlap counts once. |
| Mimic · 50 / 280 | False smooth shell twitching at seams. At midpoint stops, eyes open, teeth unfold. | Rolling 40/6. After 1.5s cone warning a single locked 320-unit lunge, then becomes a 40 HP chaser. |
| Living · 56 / 290 | Faces bulge under surface. Each absorbed regular adds radius 5 and slows by 12. | 8 player. At four absorbs, stop, unfurl limbs over 1.5s into a 260 HP Rimejaw variant for 12s. No boss overlap. Otherwise burst on exit. |

Use swept circle intersection against moving targets. One hit per ball generation and target. Ordinary imps, shamblers and specials drop 1, 2 and 3 energy respectively, including burrowers as specials. Regular kills grant energy, score and combo regardless of who baited them. Absorbed live enemies are removed without rewards until the ball breaks, then release one energy per absorbed body. Bosses resist displacement, conversion and hard freeze. Apply 25% ball damage and 20% slow for 0.6s to bosses. One source cannot farm repeated contacts.

Interaction order on the same tick is Golden collection → existing rider → Core L5 absorption → Wings L5 ride → Arms L4 deflection → Eye L4 split → ordinary impact. Require a deliberate approach for contact powers (input toward ball for 12 ticks), except automatic ranged split. Only Avalanche and Glacier are eligible. With P1 enabled, Core fires a free orbit shot immediately. Wings mounts for 1.2s with lateral steering ±60, exit on reverse or timeout at a safe cell with 0.6s grace. Arms sends it away along facing for 2s. Eye cuts it into two friendly halves at ±20° for 2s. Maw L5 converts a lethally bitten frozen regular into a friendly radius-26 ball for 1.5s. Friendly shots deal 40 once per target, never mutate other balls or harm the player.

After the tutorial, place one drift per 18s outside boss locks, max two, visible for 12s. Open within 54 units for 0.25s, on three distinct hits or one ball. Pre-roll with drops stream. Gold flecks 35% grant six energy, steaming vent 25% heals 15 or shields one hit for 6s at full HP, ears 20% release a helper firing 10 every 0.5s for 6s, teeth 20% warn 1.5s then release three imps. Expiry collapses quietly. Snowmen and wood signs break into powder in one heavy hit, ice spires into three harmless chunks. Props never block movement.

## D05 · Anatomy and offers · R06 R09 R17 R18

Keep starter outside four winter sockets. Each offer draws distinct enabled parts below L5, including upgrades to installed parts. Reserve one missing compatible partner when possible. Prefer one owned upgrade and one unowned pick, fill from shuffled remainder. Exclude new parts at capacity. Show fewer cards when necessary. No rerolls in the launch rules. With no legal picks convert each full threshold to 10 HP or 25 points when full. Preview next level, partner icon and live silhouette. On confirm clear input and resume from the same tick. A stale double tap cannot choose the next menu.

Each cell adds to prior levels unless replacing a number. Damage is per hit. Cooldowns start on equip with immediate first use when eligible. Angles centre on nearest target or movement fallback. Core, Heart and Spine are passive. The right half of each cell defines visible anatomy at gameplay scale. Upgrade a visible surface even under a dominant fusion.

| Part · anchor | L1 | L2 | L3 | L4 | L5 |
|---|---|---|---|---|---|
| Glacier Maw · chin | Bite nearest in 80 arc radius, 90°, 22 every 1s. Two crystal teeth | Radius 110 and 130°. Hinged jaw extends | Freeze 1s on hit. Breath coils through vents | Throw one frozen regular 260 units for 35 on impact. Lower tusks curl | Convert lethal frozen bite per D04. Jaw opens into rotating ice mill |
| Blizzard Wings · back | While moving shed vortex every 1.6s, radius 60, 8 per 0.3s for 1.2s. Small paired fins | Radius 85. Second feather row | Two vortices offset ±50. Wing tips fan apart | Pull regulars inward 70/s. Hollow spiral feathers | Ride eligible balls. Spread into long steering sails |
| Frost Tentacles · flanks | Lash nearest within 160 for 20 every 1.4s. One waving tendril | Reach 210. Suckers light in sequence | Pull regular 100 toward strike point. Hooked tip | Second arm targets a different enemy. Twin coils | Fling caught regular away 300 for 45 splash radius 70. Tips open into grappling hands |
| Aurora Eye · brow | Beam 16 every 0.9s at range 360. Single bright pupil | Bounce once within 150 for 12. Split iris | Bounce twice, unique targets. Orbiting lens | Split incoming eligible ball once per 4s in beam path. Prismatic lashes | Bounce four times, 18 each. Crown of pivoting lenses |
| Avalanche Core · belly | One orbiting sphere at radius 72, 14 contact per target every 0.6s. Clear belly window | Two spheres opposite. Second rotating ring | Grow radius of each sphere from 12 to 24 over 3s, damage 24. Snow gathers in layers | Launch oldest every 3s at speed 400 for 45, replace at minimum size. Opening hatch | Absorb per D04, fire bonus shot immediately. Toothed intake iris |
| Icicle Spine · dorsal | Six radial spikes every 2s, 12 each, range 250. Short ridge | Eight spikes. Longer alternating spines | Pierce two additional targets. Barbed tips | Repeat after 0.25s rotated half a gap. Ridge flexes like a fan | Shatter frozen targets on impact. Full crystal halo |
| Frozen Heart · chest | On damage freeze regulars within 120 for 1s, cooldown 4s. Pulsing heart | Radius 180. Frost veins reach limbs | Also pulse every 6s. Second heartbeat ring | Gain one-hit shield for 1s after pulse. Shell closes | Pulse deals 32 and shatters already frozen targets. Heart unfolds like a snowflake |
| Yeti Arms · shoulders | Slam nearest within 140, radius 70 for 28 every 1.5s. Furry fists | Radius 100. Wider knuckles | Push 90 over 0.25s. Elbows grow horns | Deflect eligible ball on approach. Broad ice palms | Echo a second slam 0.3s later at projected target for 35. Massive jointed forearms |

For throws, mark target airborne and non-contact during travel (0.4s), hit one distinct regular or land at endpoint, then restore if alive. Ignore boss grabs and use base damage. A frozen normal is immobile and cannot attack. Further freezes extend to at most 2s from first application, followed by 1s immunity. A heavy hit, marked shatter or lethal hit on a frozen target breaks the shell and deals 18 within 85, freezing up to three closest neighbours for 0.6s. Descendants carry chain ID and depth. A target shatters once per chain. Maximum depth two, 24 secondary hits per root and 48 per tick across roots. Keep earliest serials. Excess becomes harmless chips. Never recursively spawn a second root from descendant damage.

## D06 · Fusions, combos and secrets · R06 R10 R11 R14 R18

Maw + Arms and Eye + Wings require L1 each. Early partners for the first three choices are Arms, Wings and Eye respectively. Check at 25s and after each later acquisition. Other recipes require L2 of the first named part and L1 of the second. Keep component attacks. Earn once, grant automatic first cast and keep until run end. First-part previews follow the same pair mapping. Temporary versions never stack with learned versions. Acquiring during a preview removes its timer and promotes without recasting twice. No valid target means a harmless example on an effigy and an armed first cast on the next valid target.

| Fusion | Combat loop | Reveal → impact → persistent read |
|---|---|---|
| Northern Lights | Every 5s sweep three rays 360° over 1.5s, range 380, 12 per enemy per 0.25s across rays | Iris opens vertically, wings unfold into three glass sails. A ribbon threads through each lens, sweeps snow into coloured spokes. Forked aurora mantle trails behind the eye. |
| Abominable Beast | Every 6s grow for 2s, bite a 150-radius forward semicircle for 90 and devour up to five lethal regulars, heal 2 each | Fists plant, jaw drops, shoulders heave out of compacted snow. Twin impact rings throw powder. Heavy forearms and tusks remain between growth bursts. |
| Snow Kraken | Every 5s grab two nearest eligible balls within 340 or form replacements, fling at densest cluster for 65 each, radius 95. Ties by serial | Ground splits under flanks. Arms coil around visible spheres, lift and snap forward. Two extra feelers remain, following nearby balls. |
| Absolute Zero | Every 7s freeze within 240 for 1.2s, shatter after 0.8s for 38 plus bounded chain | Heart contracts, spines fold inward, then a six-sided shell opens. Fracture travels outward to targets. A breathing lattice stays on the chest. |
| Whiteout | Every 6s become a steerable vortex for 2s, pull regulars within 185 at 120/s, deal 16 per 0.25s | Wings wrap the core, lift into a spiral and peel open at touchdown. Hollow rotating collar persists, eyes visible through the centre. |

Use additive attachment slots. Most recently earned permanent fusion owns contested geometry, earlier ones retain a distinct small crest and regain emphasis on cast. Borrowed overlay sits above earned anatomy, then temporary body size, then status rims. Rebuild from current state on expiry. Never restore a stale pre-upgrade sprite. Vortex/ride control beats displacement. Kraken ignores reserved or mounted balls. A temporary cast does not suppress a later permanent part.

### Combo rules

Reset after 180 active ticks without a qualifying kill. Add each death once including avalanche, companion and chain kills. Never count fragments, despawns, summoned copies with no reward, same-target overkill or an absorbed body twice. Resolve all crossed steps in ascending order and display only the highest toast plus a count-up. Best chain never resets. Combo buffs expire at chain break except the final timed form.

| Kills | Benefit | Feedback |
|---:|---|---|
| 5 Rampage | Attack rate ×1.2 | Teeth chatter and tempo pip appears |
| 10 Bloodlust | Speed ×1.15 | Twin foot trails and low heartbeat |
| 20 Monster Madness | Double starter pellets across 36° | Cheeks split into paired firing vents |
| 35 Unstoppable | Primary kills deal 15 within 65 once, no explosion descendants | Chest vent emits expanding shock rings |
| 50 MONSTERLOOM! | Giant for 5s, 40 trample per target per 0.5s, cooldown 25s | Creature braces, bursts through snow shell, heavy footprints, countdown and settling bounce |

Cap attack rate ×2, movement ×1.5, damage ×3 and starter count six. Compute each tick from base and active sources. Giant sources share the largest scale and latest expiry, never multiply. Tiny and Giant exclude one another. If Tiny is active, queue a single earned Giant immediately after Tiny. If on cooldown grant 50 score instead. Pause holds both clocks.

P2 secrets use feats, never random hidden odds. Three deflections during one Snowball Apocalypse unlock Mirror Antlers (reflective branching crest, clue after two). A single shatter chain with eight credited victims unlocks Glass Bloom (petals unfurl then orbit, clue at five). Ensure a three-lane staggered pattern is available. A perfect first boss with no HP damage grants rare Polar trim, with a cracked silver crest on near miss. Apply a 0.4s cosmetic reveal after combat, then retain through results. All variants are cosmetic. Do not show empty entries for disabled recipes.

## D07 · Deterministic intensity director · R12 R13 R15 R16 R27

Tutorial owns [0,60). Boss takes priority over events, events over ambient passes, safety over all three. Suppress new ambient passes and events through miniboss activity and 5s after its exit. Reserve [160,165] and [232,240] for arrivals, then final boss through terminal. Cancel expiring event-owned hazards gently before a boss. Roll first event checkpoint 20–30s after 60s, then add a seeded integer 20–30 to each scheduled tick in seconds. Check duration plus warning plus 3s clearance before the next reservation. If blocked, skip that slot, never catch up. Boss attacks replace events with snowball and drift interactions.

Maintain integer counters for last 8s of hits, kills, stillness, time since choice, nearby enemies within 180, last two event IDs and previous phase. Between encounters cycle Build (8s, ×1 regular rate), Peak (5s, ×1.35), Relief (5s, ×0.45). Enter Relief immediately at HP ≤30 or two hits over 5s with 10s cooldown. No damage or enemy health scaling in response to success.

1. At checkpoint construct eligible enabled rows in stable ID order. Exclude running event, last event, own cooldown, invalid geometry, exhausted caps, unsafe combinations and unmet prerequisites. Exclude last two if at least three alternatives remain.
2. Start with D08 weights. Danger doubles aid and removes threat. At 12+ kills without a hit in 8s double spectacle or threat. A chain ≥15 doubles Stampede if safe. No choice for 25s doubles Loot or Madness. Still ≥4s places a nearby drift if none exists. Two consecutive projectile-heavy windows (>75% direct damage each) favour a telegraphed flank next Build, one extra burrower replacing one regular.
3. Precompute one integer roll from events stream even on an empty pool. Cumulative weighted selection over allowed IDs. Empty or low-HP post-hit fallback is a healing vent and quiet interval. No repeating blocked event as a fallback. After any event, force 4s relief.
4. Keep an ordered local diagnostic ring of last 16 decisions. Include active tick, candidates, exclusions, weight changes, roll, policy and selected ID. No outcome updates any later run.

## D08 · Event catalog · R12 R13 R18 R20

One active major event. Numbers are weight / active seconds / cooldown seconds from end. Give 1.5s advance notice, 2s for moving lanes. All have a named shape badge and remaining-time arc. Each owner expires its modifiers and unspent hostile spawns without rewards. Existing normal damage and earned upgrades remain. P0 rows are the first three.

| Event · class · numbers | Rule and eligibility | Tell → active → exit |
|---|---|---|
| Snowball Apocalypse · threat · 12/8/45 | Three passes at 0, 2.5 and 5s with individual warnings. Replace ambient balls. Require connected safe path. | Snow shelf caves, striped lanes rumble, plumes settle into collectible tracks. |
| Frozen Time · aid · 10/4/50 | Freeze nonboss movement, hostile fire and contact. Player and active clock continue. Withhold ambient balls. | Clock crystal closes, enemies hang mid-step, cracks flash 0.75s before thaw and shots fade harmlessly. |
| Mutation Madness · aid · 10/7/55 | Borrow one enabled unowned fusion, seeded. Skip if none. | Outline of mystery limb, D06 reveal, dotted timer and limb dissolves into loose snow. |
| Tiny Terror · spectacle · 8/6/55 | Scale visible body to 0.7, rate ×1.8. Exclude Giant and ride. | Compress into puff, frantic feet and rapid vents, spring to current build. |
| Giant Mutation · spectacle · 8/6/55 | Use D06 Giant. Up to 5× projected silhouette via translucent outer limbs, solid body ≤2×. Exclude Tiny and active Giant. | Cracked outline swells, footprint waves, snow sloughs off shoulders. |
| Loot Blizzard · aid · 9/7/50 | Spawn two one-energy stars per second in reachable alternating arcs, expire after 4s. | Gold wind pennants, falling star shadows, last stars become sparkles. |
| The Great Escape · threat · 7/8/70 | A jaw follows a trail delayed by 2s at ≤180/s. Radius 65, 10 damage with 1s contact cooldown. Require open space. | Bite marks trace pursuit, enormous mouth surfaces behind, dives away. |
| Mirror Monster · threat · 7/10/75 | Snapshot silhouette, 180 HP, copy only starter at half rate, 5 damage per volley after 1s cone tell. No recursive copies or loot rolls. | Reflection cracks free with hostile notched rim, inverted stride, dissolves into shards. |
| Icequake · threat · 8/7/55 | Three fissures at offsets 0, 2, 4. Telegraph 1.5s each, 8 damage per crossing, persist 1s. Validate escape. | Ground pulses, toothed chasms open, plates slide shut. |
| Monster Stampede · spectacle · 10/7/50 | Four waves of 18 fragile imps 1.5s apart along two open lanes. Limit by free pool. | Distant hoof prints, directional trails, survivors retreat without kill credit. |
| Midnight Aurora · aid · 9/7/60 | Rate ×1.5 and ability damage ×1.4 within caps. | Sky curtain threads into body parts, glowing tips pulse on attacks, light drains upwards. |
| The Snow Is Alive · threat · 9/8/55 | Up to three marked drifts grow legs, jump after 1.5s, deal 6 in radius 46 once. Require two usable sites. | Eyes blink asynchronously, teeth unzip and stems spring, surviving shells bow and crumble. |

No competing major events. Halt ambient hazard creation during all events. Let previously warned passes clear first. Music and lighting follow the winner, never mixing multiple full-screen overlays.

## D09 · Enemies and bosses · R15 R16 R18

Base contact cooldown uses player grace. HP factor 1 + 0.15 × floor(t/60) for regular spawns only, round to integer. At 25s replace introductory feed with a fractional budget of 1.1 + 0.009t bodies/s times phase factor, cap carry at three, max 140 regulars and eight specials. Boss active ×0.4. Weighted bag per spawn uses active rows only. Place outside view with 48 margin, favour alternating sides. Stage visible scripted arrivals with a 1s harmless tell. Retreat beyond two diagonals without reward. No unseen damaging shots.

| Enemy · unlock · weight | HP / speed / hit | Shape, tell, action and response |
|---|---|---|
| Snow imp · 0 · 40 | 10/120/5 | Triangular ears bend into a run. Weaves no more than its own width, breaks into ear-shaped chips. |
| Packed shambler · 3 · 30 | 30/55/8 | Square stack wobbles, leans toward player. Slow target for avalanche bait. |
| Burrower · 12 · 12 | 22/95/6 | Moving seam stops, two eyes surface, ring warns 1.2s before emergence. Cannot damage or be hit underground. Exposed for 4s. |
| Lantern skater · 75 · 8 · P1 | 36/80/8 | One blade lifts, orange arrow locks for 1.3s, rush 240 in 0.6s then spin helplessly 1s. |
| Powder puff · 100 · 6 · P1 | 48/65/6 | Bulging twin cheeks split on death into two half-size 6 HP motes for 4s, no extra splits or rewards. |
| Hail caller · 130 · 4 · P1 | 55/50/5 | Antlers ring at range 300, draw three dotted lines for 1.4s then fire at 170/s every 4s. Projectiles expire at 3s. |

After 18s two unfrozen identical regular chasers of equal tier in contact for 1s compress for the last 0.35s. Cancel on separation or lethal hit. Lower serial survives, HP becomes sum of remaining HP ×1.1 rounded up, damage +2, speed ×0.9, reward summed once. At tier two twin faces shoulder outward and a short 80-unit rush follows a 1s lean every 5s. At tier three a third eye tears open and the rush ends with a marked radius-54 stomp after 1s. Cap tier at three, replacements at four per tick. No boss, elite or scripted tutorial victim participates. At 28s guarantee first elite, then every 35s outside locks promote one regular if fewer than two. Crown forms from three shards, body ×1.25, HP ×2.5, extra warned stomp every 6s. Death grants six energy instead of ordinary reward.

| Window | Choreography and counterplay | Transition and reward |
|---|---|---|
| 60–85 Rimejaw · 520 HP | Jaw opens along ground, striped 2s lane, charge 360 units in 0.9s for 12. Rest 2s. Repeat every 6s with an Avalanche on alternate passes. | At half HP shell splits, second jaw unfolds, two offset warning stripes replace straight charge. Lure ball into jaw for 2s stun. Kill drops 10 energy and 10 heal. Timeout retreats, no reward. |
| 165–190 Bellback · 940 HP | Bell dome rises from a drift. Every 5s raise two ice pylons with 1.5s rings, radius 54, 10 damage once. Pylons crumble on ball impact or after 3s. | Half HP bell fractures into shoulder drums. Alternate rings with Glacier lanes. Destroy pylon to stagger 1.5s. Same reward and retreat. |
| 240–300 Frost Mother · 3200 HP | At 232s dark shadow lifts arena snow. At 240s crown and hands breach. Above ⅔ HP, alternate 2s palm circles radius 86 for 14 and single rolling lanes every 5s. | Each threshold interrupts new attacks for 1.5s, sheds armour harmlessly and exposes a brighter heart. Preserve overflow damage. |
| ⅔–⅓ HP | Antlers fork and eyes multiply. Alternate paired separated lanes and two marked drifts with imp spawns every 4.5s. One safe glowing drift every other cycle. | Ball strike to chest interrupts next cast for 1s. At ⅓ wings tear free from mantle, heart unseals. |
| Last third | Wings drive three staggered rolls, then a 2s marked centre slam radius 120 for 16. Repeat every 7s. Clear ordinary hazards before slam. | Kill folds wings inward, heart cracks, aurora escapes and ends run. At 300s surviving Mother dissolves into dawn, display “Survived” instead of “Defeated”. |

Apply D04 route validation for every dangerous pattern. No contact damage during emergence, stagger, transition or retreat. Body contact otherwise 8. Telegraph attack direction after repositioning. Living ball's variant uses only first charge, no secondary balls. Do not count a timeout as a boss kill. Present player defeat as limbs curling around the core and sinking into a soft mound. Show the last intact portrait on results.

## D10 · Art direction and transformation choreography · R09 R10 R11 R14 R15 R16 R17 R18 R19 R20

### Readability before ornament

Design at a 360×780 phone preview. Original clustered pixel shapes, nearest-neighbour sampling, dark navy keylines and two-step light ramps. Warm coral face and pale rim against desaturated blue snow, cyan faceted friendly ice, amber diamond loot, magenta toothed hostile zones. Test grayscale. Shape, motion and position convey meaning without colour. Base monster about 64 world units wide. Draw a steady 36-unit core ring, never hide it behind a foreground limb. Draw priority from low to high is snow, tracks, ground marks, shadows, actors, foreground limbs, impacts, critical danger edges and core, HUD. Keep solid overlays out of the central dodge area.

Rig anchors use normalized body width/height, origin at centre. Eyes (0,−.25), mouth (0,.22), wings (±.38,−.15), arms (±.45,.06), tentacles (±.34,.32), spine (0,−.42), heart (0,0), belly (0,.26). Offset heart upward when Core equipped. Face flips at root. Keep text, radial indicators and warning arrows unflipped. Clamp visual following to avoid detaching. Animate 4-frame idle breathing, 6-frame stride, blink every 2–4 visual seconds, 2-frame cheek recoil, brow squeeze on hurt, feet bracing on heavy casts. Independent limb tips lag by 60–110ms. P1 add tip flex, secondary wind motion and rim light facing the closest glow. Impacts bend the receiving side first. Draw enemies with different movement rhythms even as silhouettes.

### A visible change is a deliverable

For each D05 cell require an authored silhouette or moving articulated detail, a short acquisition clip, a cast contact pose and an idle loop. For each D06 row require bespoke major poses, impact and sustained anatomy. For D08 and D09 require anticipation, active and release poses. Never ship a placeholder rectangle, toast-only or tint-only transformation. At reduced effects retain shape, travel path, danger edge and distinct start/end poses.

| Trigger | Timing in active milliseconds | Motion, sound and recovery |
|---|---|---|
| Spawn | 0–80 compress, 80–220 spring, 220–380 settle | Powder parts down centre, core visible from frame one. Soft pop and two blinks. |
| New part | 0–90 gather, 90–240 extrude, 240–400 settle | Energy streaks to exact socket, joint pushes skin outward, limb snaps into working pose, first use draws path. Pitched two-note confirmation. |
| Level | 0–70 pull back, 70–190 unfold, 190–300 settle | Old tip retracts, new outline replaces it from root to tip. L5 distinct accent and expanded idle loop. |
| Major fusion or form | 0–120 anticipation, 120–260 buildup, 260–460 reveal, 460–560 impact, 560–900 demonstration | Snow draws inward, core pulses once, jointed silhouette breaks free per D06, outward ring parts snow, signature attack fires at 560ms rounded to tick 34. Retain pose after settle. |
| Expiry | Last 1s broken rim, final 250ms shed | Dotted outline contracts, borrowed limbs flake away, restore underlying active form at expiry, descending chime. |
| Enemy merge or elite | Last 350ms contact or 450ms promotion | Two bodies pull toward seam, eyes remain separate, new head or crown unfolds. A bass knock marks commitment. Delay first attack until tell completes. |
| Boss and event | D08/D09 telegraph clock | Displace terrain first, reveal face then weapon, demonstrate attack safely, keep weak spot and destination readable. Exit sheds snow away from player. |
| Freeze and shatter | 100ms crust, hold by status, 160ms break | Facets climb from feet, pupils track, a white fracture crosses target, directional chips inherit hit direction. A short crack per group. |
| Defeat or victory | 0–300 release, 300–750 pose | Quench hostile effects, hold final anatomy in portrait, play result sting once. Retry available without waiting for decorative particles. |

Gameplay commits immediately except scheduled first demonstration. Keep moving and firing. Major transitions at the same tick combine into one impact with ordered attachment reveals and distinct first-use arcs. If another arrives mid-reveal, retarget from current pose, preserve each new feature and suppress a second shake within 0.5s. Never delay a damaging tell for a transformation. On return from background, restore pose by active tick. Temporary effects destroyed before demonstration cancel their pending cast. Critical warnings stay anchored during camera movement.

### Asset inventory and inspection

| Family | Required originals and acceptance captures |
|---|---|
| Player | Body, face, damage, idle, locomotion, spawn, defeat, victory. Eight socket families × five distinct level reads, mirrored anchors, combined atlas alignment and results portrait. |
| Transformation | Five named fusions, two size states, two secrets, Polar trim, borrowed rim, five combo accents. Capture before, silhouette at reveal, attack, idle under load, reversal and low-effects alternative. |
| Hostiles | Six regulars, merge tiers, elite crest, split motes, two minibosses with two phases each, three Mother phases, mirror and Living variant. Capture intent and response separately. |
| Winter field | Seven ball rolls with rotating seams, shadows and burst, four drift clues, tracks, drift legs, signs, snowmen, spires, craters, hazard decals, ice, aurora and dawn. |
| Interface and sound | Offer icons, recipe links, event badges and timers for 12 events, warning shapes, body card, discovery silhouettes. Audio cue sheet for attacks, pickups, hazard, combo, form, boss, ambience and results. |

Use winter-prefixed atlas and cue IDs. For each item list dimensions, pivot, frames, loop, owner, licence, file weight and reduced alternative. Reuse compatible frame regions and palette ramps. Review contact sheets and short real-time clips at normal and low quality on a phone. Hide text and audio, ask “What changed? What will it do? Where would you move?” Record misses per form. Repeat with combined builds and moving threats. Reject if the new body region is hidden or impact lacks a clear cause.

## D11 · Interface, audio, rewards and measurement · R19 R20 R21 R22 R23 R24

- Render snow tracks every 20 world units travelled, fade over 2s. Ball troughs last 4s, cracks end with the hazard. Trees and signs cast low contrast shadows. Local glow around mutations, faint aurora at peak and warm dawn shift in last 15s. Never tint the damage boundary. Blizzards stay behind actors. No flash strobe.
- Light hits use 60ms directional squash, heavy blows use up to 45ms local pose hold, 2 logical pixels of shake over 100ms and outward powder. No simulation hit stop. Limit pickup pitch rise to eight steps then resolve. Limit repeated crack sounds to six/s. Reserve two warning voices, one transformation, one UI and four ordinary. Duck ambience and optional original music during warnings. Use quiet wind in Relief, percussion in Build, an extra pulse in Peak, low boss layer and a dawn cadence. Unlock audio on user gesture, pause on blur, handle rejected unlock silently. Never require sound.
- HUD top left HP and XP, centre countdown then boss bar, right pause. Keep combo and timed form near edges. Ground arrows survive banners. Provide at least 44 CSS-pixel touch targets, safe-area insets, readable keyboard focus and labelled controls. One contextual hint at a time. Show “Survive until dawn or defeat Frost Mother” at final arrival. Reduce motion disables shake, zoom, hold, heavy parallax and particle showers. Separate volume/mute and persistent controls. No mandatory account gate for standard runs.
- Score = floor(active seconds) + 10 × qualifying kills + 5 × credited ball kills + 100 × elite kills + 250 × scheduled miniboss defeats + 1000 × final kill + 300 × successful ending + conversion and cooldown points. Elite and boss additions are bonuses. Keep score a nonnegative safe integer. Equal scores share placement where supported. Show score breakdown, run title assembled from earned dominant recipe or top part, portrait, kills, best chain, deflections and actual bosses defeated. Retry is the primary action.
- Save versioned winter-only discovery IDs, cosmetics, bests and recent settlement IDs. Keys start winter/v1/. Merge sets by union and bests by max. Unlock snow scarf on first survival and aurora rim at three earned recipes across runs. Count enabled recipes only, show silhouettes and partner hints. Ignore unknown IDs, quarantine malformed data, do not overwrite newer schema. Offline keep session awards marked unsaved and retry idempotently. Never serialize combat state into Classic saves.
- Daily seed = D02 hash of winter/dateUTC/rulesVersion. Capture trusted date at start. Require supported authoritative attempt claim and separate board before ranked play. One atomic claim per player/date/rules, pin across midnight, settle by unique attempt ID. On ambiguous claim query status, otherwise practice without posting. P2 friends use versioned mode, seed and manifest in a validated link. Invalid or unsupported invite returns to winter landing with explanation. Generate a local portrait card, use platform share only on explicit tap, offer copy when supported, never auto-post. No ranking in practice or friend runs.
- Local event record uses ephemeral run ordinal, version, submode, active tick, elapsed foreground seconds and event. Capture title selection, ready, first movement, kill, hit, offer, choice, avalanche bait, form type, 10/30/60s, boss, death, success, explicit quit and retry within 30 foreground seconds. Collapse duplicate milestones. Compare active-at-t divided by observable starts, report censored counts, deaths and quits separately. Report retries per observed result and choice delays in foreground time. Do not count hidden time as abandonment. No raw input upload, names, links, profiles or ad identifiers. Separate optional aggregate consent from replay diagnostics.

## D12 · Performance budgets and error handling · R18 R25 R26 R28

Initial budgets for release profiling, independent of MLEE. Measure on a named midrange phone and a low-end device over three full runs including stress. Aim 60 fps, p95 frame ≤20ms on reference and ≤34ms on low, simulation p95 ≤6ms on reference. Record model, OS, browser, resolution, cold load and sampling method. Never assert an unmeasured result. Verify the existing 15 MiB total and relative paths with npm run check:size. Allocate a provisional 4 MiB incremental art and audio budget, inspect the current bundle first.

| Pool | Limit and deterministic overflow |
|---|---|
| Enemies | 140 regular including elites, eight special, one scheduled boss reserved separately. Refuse excess newest regulars. Clear optional slots for guaranteed beats. |
| Projectiles | 600 total matching existing capacity. Reserve 60 for player starter, 100 hostile tells and 440 additional. Recycle expired first, then decline new secondary shots in serial order. Never show an undelivered damaging shot as live. |
| Orbs | 300 visible. Combine excess with nearest stable existing drop, preserve value. |
| World | Six hostile balls including children, eight friendly, twelve ground effects, two drifts. Reserve before tell. Skip optional patterns when slots are unavailable. |
| Render | 320 particles normal, 80 low, 24 tracks low and 96 normal. Reuse sprites and buffers. Discard farthest cosmetic debris first. Persistent anatomy and warning geometry have dedicated capacity. |

Cut weather, lights and fragments in that order after 2s of slow frames. Recover one quality step after 8s stable. No change to input quantization, spawn rate or active hitboxes. After ten retries confirm no increase in live listeners, old tweens, audio loops, pooled instances after warmup or abandoned session references. Missing critical atlas or invalid rule data prevents winter start only. Missing decorative audio uses silence. Invalid saved data never triggers an automatic destructive reset. Debug overflow reports include tick, seed, pool and refused count.

## D13 · Future integration seam · R13 R26 R27

The winter core owns a synchronous versioned decision contract. At each optional checkpoint build a frozen observation with schema version, tick, phase, normalized HP band, recent hit/kill counts, dominant damage family, combo band, seconds since choice, lane occupancy and eligible candidates (stable ID, integer weight, exclusion-free parameters). No live entity, mutable buffer, user profile, platform identifier or RNG object escapes.

The jam provider accepts this snapshot and one pre-drawn roll and returns one allowed ID or abstention. The core computes the baseline once, validates selection, rechecks safety at execution and owns all spawns. Empty, malformed, stale, throwing or unknown output selects the stored baseline without extra draws. Startup, tutorial, fusion recipes, collision, reward, boss schedule and safety remain outside the policy. The launch build binds only the rules provider. Never load a speculative adapter.

Deferred only, a separate integration package may translate these fields into MLEE observations and map approved suggestions back to candidates. Start with shadow comparisons on explicit opt-in casual runs. Compare coverage, latency, disagreement and failures. If later approved, permit one bounded event ID at a checkpoint using already available results. Never await inference in a step. Missing or late output falls back. Add separate versioned candidate sets for composition, tactics, difficulty bands, offers and authored enemy variants only after parity review. Keep classic evolution state separate, never train from winter by default. Store accepted IDs and versions for playback. Competitive runs use rules only. Rules replays recompute, optional adaptive replays validate logged IDs without models. Removing the adapter must restore jam behaviour.

## D14 · Correctness properties and testing strategy · R01 R02 R25 R26 R27 R28

Tag TypeScript property tests with the feature name winter-jam-snowmageddon and property number. Run at least 100 generated cases per property, retain minimized failing seeds and targeted boundary examples.

1. **Replay** — canonical ordered gameplay including timers, pool generations, pending awards, queues, decisions and stream states matches at each 60th tick and terminal across render cadence and quality. On mismatch compare per tick. Exclude presentation and wall time.
2. **Isolation** — interleave Winter, Classic and existing competitive runs, vary AI flags and fake unavailable services. Existing hashes, stored progression, RNG and attempt counts unchanged.
3. **Opening** — scripted, idle, circles and adversarial pickup avoidance receive both gated offers and first form on schedule while alive. Death prevents subsequent beats. Pausing on every boundary loses no warning.
4. **Motion safety** — every committed hostile pattern has a valid path under D04 or is downgraded. Swept collision handles grazing, same-tick crossovers and slot reuse. No duplicate hits per pass.
5. **Conservation** — energy gathered equals spend plus balance including explicit grants and conversions. One terminal credit per serial. Merge, despawn, absorption, simultaneous impacts and chains respect limits.
6. **Anatomy** — legal offers only, recipe monotonicity, no preview unlock, correct geometry after simultaneous expiry and upgrade. Test each level and all compatible pairs.
7. **Director** — no illegal overlap, cooldown violation, post-boss burst or extra random draw on fallback. Every enabled event reachable in a constructed safe state.
8. **Lifecycle** — pause, death, victory, retry, midnight, failed storage and duplicate completion leave one result, no stale owner and no unpaid duplicate score.
9. **Bounded work** — saturate every cap including split, merge, frozen chain, combo and projectiles. Verify finite values, bounded queues and unchanged simulation on low effects.
10. **Policy** — invalid, late and absent suggestions replay identically to baseline. Prove no model or network startup is required.

Use Vitest and fast-check alongside device inspection. Re-run the historical harness before comparing candidates, report first-minute percentiles and missing counts. Compare five unfamiliar players per iteration with order counterbalanced where practical. Ask for unaided first actions, inferred hazard use and willingness to replay. Treat small samples as diagnostic. Capture cold start, first minute, maximum chaos, each transformation and final outcome with effects both enabled and reduced. Record actual build and unresolved failures in the release review, never regenerate Classic fixtures to hide a difference.
