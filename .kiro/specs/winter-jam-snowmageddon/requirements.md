# Requirements Document — Monsterloom · Snowmageddon

## Introduction

A five-minute, portrait-first solo expansion for Monster Mash Survivor. Eat. Mutate. Survive the avalanche. In the first run a new player should discover that snow hides living things, that a hazard can be aimed at a crowd and that the creature they control can change shape and fighting style. Classic, multiplayer and the ongoing Living Ecosystem Engine (MLEE) project retain their own rules.

Read [design.md](design.md) for the normative content tables and [tasks.md](tasks.md) for dependencies and verification. This is a specification. No feature, playtest or release is claimed complete.

## Evidence and interpretation

The existing [balance](../../../src/data/balance.ts), [parts](../../../src/data/bodyParts.ts), [stages](../../../src/data/stages.ts), [swarms](../../../src/data/swarmEvents.ts), [recipes](../../../src/data/mutations.ts) and [Frenzy](../../../src/sim/systems/FrenzySystem.ts) explain the concern. One 10-damage projectile each second faces offscreen chasers with 10 or 30 base HP and immediate fractional HP growth. Six collected energy buy the first choice. Two chaser types share the first minute. Bats and elite eligibility begin at 60s, the first ring at 165s and the Night Mother at 450s of 540s. Four charge per kill against three lost per quiet second makes early Frenzy unlikely. The design delays both a build decision and the visual proof of evolution.

Earlier exploratory headless measurements in this conversation used seeds 1–100 per movement style, fresh default runs, 60 Hz, no bonuses or adaptive systems, first offer on menus, 60s maximum. Missing milestones counted as infinity for the median. Random headings used the existing [script helper](../../../tests/mlee/helpers/scripted.ts). Circular movement used (cos(1.2t), sin(1.2t)). These are historical observations, not fixtures or human analytics.

| Movement | Median first kill | Median first level | Reached level by 60s | Mutation / Frenzy by 60s |
|---|---:|---:|---:|---:|
| Script | 7.4s | 32.0s | 82/100 | 0 / 0 |
| Standing still | 7.1s | unreached | 16/100 | 0 / 0 |
| Circle | 7.1s | 35.6s | 80/100 | 0 / 0 |

99 scripted runs recorded damage by the first choice or cutoff. In a separate 20s test, three 12-damage globs every 0.45s and nearby imps changed the opening. Four imps at radius 280 with pickup 140 gave 18.6s to level. Eight at 230 with pickup 165 gave 2.9s and 41 runs hurt. Five at 280 with pickup 170 gave a 0.6s kill, 11.2s level, 93 levels reached and eight runs hurt by choice or cutoff. Multiple variables changed. Reproduce before tuning. Measure the complete winter sequence independently.

- [Microsoft Research on initial play](https://www.microsoft.com/en-us/research/publication/the-first-hour-experience-how-the-initial-play-can-engage-or-lose-new-players/) motivates demonstrating the hook early. The precise seconds below are design hypotheses.
- [The effects of juiciness in an action RPG](https://experts.illinois.edu/en/publications/the-effects-of-juiciness-in-an-action-rpg/) compares four feedback levels across 3,018 players. Prefer legible medium/high feedback and test overload at peak density.
- [Mike Booth on dramatic pacing](https://cdn.cloudflare.steamstatic.com/apps/valve/2009/ai_systems_of_l4d_mike_booth.pdf#page=81) motivates alternating pressure and relief. The winter timings and rule thresholds are local proposals.

## Conventions and scope

A run uses active simulation seconds. Upgrade inspection, user pause and loss of focus stop that clock. A reveal is a visible state transition. A preview is temporary and grants no collection credit. A fusion is an earned recipe. A lane is a warned world-space path. A qualifying kill is one terminal defeat credited exactly once. A seed identifies a layout only alongside the rules version, input and choices.

Numbered clauses are acceptance criteria. R04.2 means clause 2 of R04. P0 is the minimum submission, P1 completes core content and polish, P2 adds replay depth. Deferred work is outside the jam. A partial tier must hide unavailable content and preserve every earlier guarantee. Unless marked otherwise, numbers in design tables are initial tuning values. Changes to a guarantee require updating its test and this file.

## R01 · Jam identity and eligibility [P0]

As a judge, I can identify what was built for [Snow Surprise](https://run.world/jams/) in an existing game.

1. The entry SHALL offer a separately playable winter mode with concealed discoveries, weaponizable avalanches, winter-specific builds and its own end encounter. A cosmetic pass alone fails.
2. The release record SHALL identify original themed work built between Dec 17, 2026 noon PT and Jan 11, 2027 noon PT, contributors, rights, build and evidence. Review [official rules §§4, 7–9](https://policy.run.world/winterjam-rules.html) for eligibility, content and sponsor discretion.
3. The owner SHALL verify the public RUN build made with rundot, explicitly enter through Creator Hub before close and retain confirmation. No automated entry or incentivized votes. Editorial weighting is 40% player metrics, 40% editorial judgment and 20% theme. Voting ends Jan 15 noon PT.

## R02 · Evidence and outcome [P0]

As a designer, I can distinguish faster combat from actual interest.

1. Each balance candidate SHALL report time to first kill, hit, choice, visible form and boss, misses and deaths for all three baseline movement styles.
2. The scripted median SHALL be below 2s for a kill and within 8–12s for the first offer. At most 15/100 shall take damage before the offer. Report excluded runs and count missing milestones.
3. Human tests SHALL separately record comprehension, survival, abandonment and voluntary replay, including comments on whether the opening felt overwhelming.

## R03 · Entry and isolation [P0]

As a returning player, I can choose my experience safely.

1. Title SHALL feature Snowmageddon with an animated original monster, a five-minute label and one-tap start. Classic and current multiplayer routes remain directly reachable. Existing links take precedence.
2. Winter SHALL have fresh combat state, configuration, RNG, score and rewards. Classic unlocks, daily attempts, rooms, duel results, achievements, MLEE profile and world state SHALL remain unchanged across entry, retry and exit.
3. Disabling the winter entry SHALL restore prior navigation without deleting saves. A failed winter load SHALL offer retry and return.

## R04 · First minute [P0]

As a newcomer, I get a memorable sequence without reading instructions.

1. From tick zero the player SHALL control a snow-burst entrance with five nearby targets, triple fire, visible energy attraction and a moving shape under snow.
2. Every live run SHALL offer three visibly different parts between 8 and 12s, demonstrate a warned avalanche by 18s, stage a swarm and complementary choice by 25s and display the first transformation by 30s.
3. A guaranteed interactive drift, a two-lane sequence with a safe route, shattering and a cracking-ground reveal SHALL lead to a targetable miniboss at 60s. Low collection or missed kills SHALL never skip these lessons.
4. A paused menu SHALL never consume a warning or queue simultaneous impacts. All guarantees apply to surviving active runs.

## R05 · Combat [P0]

As a player, I can move immediately and see attacks connect.

1. Touch drag and existing keyboard controls SHALL drive movement. Auto-aim SHALL select a stable nearest target and preserve a fallback direction. No new button is required.
2. Winter SHALL start with the D03 spread, pickup and damage tuning. Opening imps SHALL die to one direct hit. Impacts SHALL show source, contact and consequence.
3. Repeated hits SHALL obey one invulnerability window. Size transformations SHALL keep a visible, consistent hurt core.

## R06 · Progression [P0]

As a player, I can steer the monster I become.

1. Choices SHALL pause threats, preview anatomy and describe the next mechanical change. Selection SHALL commit once and provide immediate feedback. Preserve excess energy.
2. First and second offers SHALL support a compatible recipe. A player choosing another route SHALL still receive the bounded preview without losing a choice.
3. The offer pool SHALL reject duplicates, unavailable recipes and capped upgrades. A full build SHALL convert surplus safely without a blocked menu.

## R07 · Avalanche [P0 core, P1 variants]

As a player, I can bait a horde into a rolling weapon.

1. Every dangerous path SHALL announce direction, width and time to impact visually and audibly, then lock. Verify an accessible escape corridor even during simultaneous events.
2. P0 SHALL ship Avalanche, Glacier and Golden. P1 adds Explosive, Toxic, Mimic and Living, each with distinct silhouette, effect, counterplay and ending.
3. Collision SHALL support enemy crushing, environmental credit, bounded chain reactions and per-pass deduplication. P0 SHALL provide deflection, riding, splitting and enemy conversion. P1 adds absorption. Resolve competing interactions in D04 order.

## R08 · Discoveries [P0 core, P1 scenery]

As an explorer, I can choose whether to disturb the snow.

1. A marked drift SHALL support proximity discovery, attacks and avalanche opening. Its contents SHALL resolve once, including simultaneous triggers. The first reward is safe.
2. Later outcomes SHALL include loot, creatures and traps with readable clues and escape time. A missed drift SHALL resolve or expire visibly.
3. P1 destructible props, cracks and ice SHALL have defined gameplay or cosmetic roles. No terrain effect may remove the last escape route.

## R09 · Anatomy [P0 four, P1 eight]

As a collector, I see each upgrade on my creature.

1. P0 SHALL include Glacier Maw, Yeti Arms, Aurora Eye and Blizzard Wings. P1 adds Frost Tentacles, Avalanche Core, Icicle Spine and Frozen Heart.
2. Each part SHALL have five selectable levels with the matching mechanical and visual changes in D05, visible from gameplay scale and reflected in the results portrait.
3. An upgrade SHALL never silently remove an existing ability. Layering SHALL respect occupied anchors and preserve the face and core.

## R10 · Legendary fusions [P0 two, P1 five]

As a builder, I can predict and earn extraordinary abilities.

1. Northern Lights and Abominable Beast SHALL ship first. Snow Kraken, Absolute Zero and Whiteout SHALL follow with unlockable, tested recipes.
2. Each fusion SHALL have a distinct windup, anatomical reveal, impact, first use and persistent silhouette. A fusion SHALL trigger once per recipe per run.
3. Multiple simultaneous unlocks SHALL keep their effects, resolve in stable order and avoid stacked camera flashes or loss of control.

## R11 · Secrets [P2]

As a repeat player, I discover rare, reproducible forms.

1. Secret conditions SHALL be achievable with shipped content, show a clue after near misses and award once. Rare forms SHALL grant no ranked stat advantage.
2. Preview, mirror and borrowed abilities SHALL never falsely mark a discovery.

## R12 · World events [P0 three, P1 twelve]

As a player, I can recognize a surprise and respond.

1. P0 SHALL include Snowball Apocalypse, Frozen Time and Mutation Madness. P1 SHALL implement all remaining D08 events including temporary forms and Mirror Monster.
2. Each event SHALL announce, activate, maintain a readable timer and visibly restore prior state. Interrupted events SHALL release every owned effect.
3. Selection SHALL respect eligibility, cooldown, non-repetition, recovery, boss exclusions and an empty-pool fallback.

## R13 · Pacing [P0]

As a player, I get periods of pressure, mastery and recovery.

1. A deterministic director SHALL schedule opportunities 20–30 active seconds apart after the tutorial, subject to boss and safety exclusions. Missed opportunities never accumulate.
2. Current-run danger and performance SHALL select bounded variations. A struggling player SHALL receive relief. A successful player SHALL retain earned power.
3. Log eligible candidates, rejection reasons, seeded choice and resulting phase for local replay diagnostics. No history across runs.

## R14 · Combos [P1]

As an aggressive player, I can sustain a spectacular chain.

1. Credited enemy defeats including environmental kills SHALL trigger milestones at 5, 10, 20, 35 and 50 with readable escalation, timeout and best-chain tracking.
2. Multi-kill frames SHALL credit every crossing once. Timed effects SHALL unwind independently without exponential child kills or leaked stat bonuses.

## R15 · Enemies [P0 core, P1 roster]

As a player, I can tell what each creature will do.

1. Two opening types, an early burrower, merge pair and elite SHALL have distinct silhouettes and intent cues. P1 adds the remaining D09 roster.
2. Merge, elite promotion, freeze, conversion and defeat SHALL be distinguishable. Merged creatures SHALL show inherited anatomy and a changed attack. Merger despawns give no kills.

## R16 · Encounters [P0]

As a player, I understand the goal and can finish in five minutes.

1. A miniboss SHALL emerge at 60s, a second encounter at 165s and the Frost Mother at 240s. Exits and timeouts SHALL be explicit.
2. Each boss phase SHALL visibly change anatomy and attack pattern. A warning SHALL precede every damaging move.
3. Defeat of the final boss or survival to 300s SHALL yield distinct successful endings. Zero HP takes precedence on simultaneous outcomes. Rewards settle once.

## R17 · Character art [P0 readability, P1 polish]

As a player, I can recognize my monster in a crowd.

1. Snowmageddon SHALL use expressive pixel silhouettes, facing, blinking, recoil, squash, moving limbs and recognizable injury and victory poses. Core and hostile outlines remain visible over snow.
2. The P1 pass SHALL include independent appendage motion, environmental light response and bespoke reactions. Every form SHALL be reviewed at phone size and against the busiest event.

## R18 · Transformation visibility [P0 for every shipped feature]

As a player, I can see what changed, why it changed and what it does.

1. Every acquired part, level, fusion, preview, temporary form, enemy transformation and boss transition SHALL have the D10 visual contract. A banner, tint or particle burst alone fails.
2. Major changes SHALL show anticipation, buildup, physical reveal, impact, ability demonstration, persistent anatomy and an ending when temporary. If no target exists, preview the trajectory harmlessly.
3. Movement SHALL remain enabled during live reveals. Any forced input lock SHALL pause simulation as well. Resume, overlap and reduced effects SHALL preserve form and intent.
4. Capture before, reveal, sustained play and exit for each applicable change. At least four of five first-time observers SHALL identify the changed body region and its consequence without HUD text for each tested signature form.

## R19 · Battlefield [P0 cues, P1 atmosphere]

As a player, I can read the terrain even during a blizzard.

1. Snow, drifts, warnings, energy, allies, enemy fire and damaging ground SHALL be separable by value, silhouette and movement.
2. P1 SHALL include footprints, displaced powder, ice fracture, destructible scenery, shadows, auroras, local lighting and varying weather. Weather SHALL never conceal actionable information.

## R20 · Combat feel and sound [P0 feedback, P1 score]

As a player, I can feel weight and timing.

1. Hits, heavy impacts, pickups, upgrades, chain milestones, warnings, death and victory SHALL use differentiated motion and sound. Warnings outrank decorative sound.
2. P1 original music SHALL follow intensity and boss transitions. Muting, interrupted audio and webview restrictions SHALL leave timing and accessibility intact.

## R21 · Interface and access [P0]

As a player using one hand or reduced motion, I can finish a run.

1. HUD SHALL show HP, energy, time, active objective, hazards, relevant form durations and combo where enabled. No control SHALL overlap a safe area or block the dodge lane.
2. Contextual prompts SHALL teach through action. No mandatory tutorial pages. Include reduced effects, shake off, sound controls, pause, retry and exit.
3. Apply shape and text alongside colour. Verify mute, low quality, touch, keyboard, narrow portrait, wide view and background recovery.

## R22 · Collection and results [P0 recap, P2 collection]

As a returning player, I have a reason to try another build.

1. Show final anatomy, earned abilities, kills, largest chain if enabled, snowball feats, boss outcomes, score and one-tap retry.
2. P2 SHALL persist discoveries, clues, bests, variants and cosmetic awards in versioned winter storage. Support safe recovery, duplicate grants and unavailable storage. No cross-mode power.

## R23 · Challenges [P2]

As a competitor, I can compare a fair run.

1. A UTC daily SHALL provide one ranked attempt per day plus practice, common seed and rules, separate winter scores and verified date rollover. Unsupported ranking SHALL fall back to explicit practice.
2. A voluntary card and challenge link SHALL recreate the correct rules and seed in unranked play. Handle invalid versions, offline state, cancellation and duplicate responses. Never attach votes or personal data to rewards.

## R24 · Engagement measurement [P0 local, P2 optional aggregate]

As a designer, I can evaluate the opening without collecting player profiles.

1. Timestamp active play milestones, voluntary retry, death, victory and known exits separately. Distinguish unknown disconnects, pauses and observation cutoffs.
2. Local measurements SHALL operate without MLEE, network or persistent identifiers. Any later aggregate reporting requires approved platform support, privacy review and applicable consent. Failure cannot block play.

## R25 · Performance [P0]

As a phone player, I can still dodge at maximum spectacle.

1. Respect D12 simulation, presentation, frame and package budgets. At saturation, degrade cosmetics first and keep essential cues and deterministic results.
2. Repeated retries SHALL release old listeners, sounds, scene timers, hazards and effects. Verify focus loss, low quality and cold launch.

## R26 · Determinism [P0]

As a tester, I can reproduce an exact encounter.

1. The same version, seed, committed choices and per-tick input SHALL yield identical gameplay hashes across supported presentation settings, render cadences and retries within the tested runtime.
2. No Phaser, platform call, wall clock, render randomness, network, training or model data may influence simulation. Replay SHALL record decision inputs and the first divergent tick.
3. Classic and existing competitive golden fixtures SHALL pass unchanged. Preserve unrelated in-progress work.

## R27 · Integration boundary [P0 contract, deferred adapter]

As a maintainer, I can ship winter while MLEE changes independently.

1. A winter-only pure policy SHALL operate with no AI services, artifacts, profile, evolution state, Python, MLEE telemetry or adaptive flags. Existing disabled plumbing in shared code must remain inert.
2. Only versioned immutable observations and finite candidate IDs SHALL cross the future decision boundary. Reject invalid outputs and retain a deterministic fallback.
3. A future adapter SHALL be opt-in, independently versioned and outside the winter core. Ranked, daily, shared challenges and deterministic replays SHALL never require inference.

## R28 · Readiness [P0]

As the owner, I can decide whether to submit.

1. Release evidence SHALL link each enabled criterion to a test or capture, include cold-start and replay runs, build and size output, a known-issues list, rights log, scope manifest and rollback plan.
2. Failure of a P0 guarantee, unreadable transformation or unavoidable tutorial hit SHALL block that candidate. Optional systems may be cut only as complete dependency groups.
3. Only the owner authorizes publication. This planning effort SHALL create no runtime code, assets, deployments or submissions.
