# Implementation Plan — Monsterloom · Snowmageddon

## Overview

Phases 0–4 complete. Gate A verified. The development preview supports movement, starter combat, part selection, pause and retry. Read [requirements.md](requirements.md) and [design.md](design.md) first. Preserve the current worktree, including concurrent MLEE work. Resolve actual paths at implementation time. Proposed winter modules may be grouped differently if the dependency boundaries remain intact.

- Each checked item requires implementation and its listed verification. At the first winter implementation task create `PROJECT_CONTEXT_SNOW.md` at the winter worktree root if absent. Read it at the start of every later session and update it after every phase and playable checkpoint. Record branch, base commit, task IDs, enabled scope, controls, test commands and outcomes, failing seeds, build and visual evidence, shared files touched, outstanding risks and next steps. Reserve `PROJECT_CONTEXT.md` for Classic, `PROJECT_CONTEXT_MLEE.md` for MLEE and `PROJECT_CONTEXT_SNOW_MLEE.md` for a future joint integration. Use Vite 5192 and debugger 9482 or higher. Coordinate shared changes and release only from reviewed merged master.
- Use a dedicated winter Git worktree when MLEE work is concurrent. Confirm working directory, branch and status before editing. Leave the MLEE checkout and its pending changes alone. Suggested phase branches are `feat/snow-p00-baseline`, `feat/snow-p01-isolation`, etc. Use `feat(snow): …` for PR titles. Base each phase on the latest merged master, or explicitly record the parent branch for stacked PRs. The owner handles commits, pushes and PRs.
- Keep winter changes in `src/winter/`, `tests/winter/` and winter-owned assets and docs. Do not edit MLEE code, schemas, fixtures or tests. Coordinate any overlapping edits to shared entry points, configuration or tooling before changing them. Keep shared diffs small and review both suites against the merged base. Branch names convey intent only.
- At worktree setup, verify these local specs and the winter handoff are available. Ignored files do not follow a new checkout automatically. Preserve the latest numbered task list and handoff between branches. Never overwrite a newer local copy or change ignore rules as part of a gameplay task.
- Phase numbers identify work areas. Dependency IDs on each task control execution. A phase heading alone does not block independent work. P0 must be complete for submission. P1 and P2 may be selected as complete groups with their own prerequisites. Deferred items require a separate future decision. No MLEE task is a prerequisite.
- Use PowerShell, existing npm scripts and repository conventions. Tests belong under tests/winter, pure rules under src/winter/core, data under src/winter/data and presentation under src/winter/render or winter scenes. Do not edit historical test fixtures. No automatic commit, public deployment or jam submission.
- For D14 property N use the tag `// Feature: winter-jam-snowmageddon, Property N: <title>` and ≥100 cases. For each visible change inspect normal and reduced effects on a phone-sized viewport, with sound muted as well as enabled. Screenshots alone cannot verify timing. Capture short clips and tick logs.

## Delivery order

| Gate | Required evidence |
|---|---|
| A · Isolated shell | Tasks 1–7 P0. Start, retry and exit without modifying Classic or touching AI. |
| B · First minute | Tasks 8–30 P0 plus 31 and 33. Two offers, avalanche bait, visible earned and borrowed forms, drift, shatter and first boss. Play this before allocating polish time. |
| C · Complete run | Tasks 34 through 42 P0 and 46. A stranger can finish, lose, retry and understand transformations. |
| D · Release candidate | Tasks 48–50 P0, plus verification for every enabled optional group. No placeholder art, dead menu entries or silently missing cues. |

## Tasks

### Phase 0 — Audit and evidence

- [x] 1. [P0] Baseline inventory. Depends on none. R01 R03 R26 R28 · D01 D14.
  - [x] 1.1 Inspect git status, current scene entry points, daily and multiplayer dispatch, RunState construction, system order, AI switches, asset source and package size. Record which symbols exist only on the MLEE branch.
  - [x] 1.2 Run npm test, npm run build and npm run check:size before edits. Preserve results and separate pre-existing failures. Record Classic golden set and social/save behaviour without rewriting them.
- [x] 2. [P0] Reproduce opening data. Depends on 1. R02 R05 R24 · D03 D14.
  - [x] 2.1 Add an isolated headless measurement fixture following tests/mlee/helpers/scripted.ts behaviour without importing MLEE tests. Track choice and damage order by tick. Simulate 100 seeds per style plus the three 20s variants from requirements.
  - [x] 2.2 Report median, quartiles, unreached milestones and deaths separately. Investigate drift from historical values before treating them as a baseline.
- [x] 3. [P0] Freeze submission manifest. Depends on 1. R01 R28 · D01 D12.
  - [x] 3.1 Record eligible work window, original asset provenance, contributors and proposed P0 manifest. Confirm shipping workflow, rollback build and available size headroom. Identify unavailable optional services.

### Phase 1 — Mode isolation

- [x] 4. [P0] Title routing and session ownership. Depends on 1. R03 R21 R27 · D01.
  - [x] 4.1 Add feature-gated title route, separate loading and run lifecycle. Preserve existing links, Classic prepareMleeRun, daily claim flow and room return. Add retry and load-error recovery.
  - [x] 4.2 Test entering and leaving every existing route before and after Winter, with delayed save callbacks and feature disabled. Assert no writes to Classic or MLEE stores.
- [x] 5. [P0] Winter catalog and validation. Depends on 3 4. R03 R09 R10 R12 R26 · D01 D02.
  - [x] 5.1 Validate unique enabled IDs, references, levels, recipes, finite values, startup choices, assets and caps outside Classic validation. Hash rules and manifest together. Reject a missing tutorial partner or unsupported submode before start.
  - [x] 5.2 Exercise minimal and complete manifests, disabled optional rows, malformed values and missing critical assets. Assert no mutation of shared defaults.

### Phase 2 — Deterministic core

- [x] 6. [P0] Run data and stepping. Depends on 5. R03 R05 R25 R26 · D02 D14.
  - [x] 6.1 Define header, fixed arena, sidecar stores, generational references, commands, independent RNG and event facts. Wire movement, fixed ticks, pause reasons, terminal arbitration and clean restart.
  - [x] 6.2 Verify D14 properties 1 and 2 at 30/60/120 Hz presentation, background interruptions and identical accepted choices. Compare hashes and first stream draws.
- [x] 7. [P0] Decision seam. Depends on 6. R13 R26 R27 · D13.
  - [x] 7.1 Supply frozen observations, candidate IDs, single roll and deterministic default. Refuse external policy selection in jam composition. Add tests for invalid suggestions using local fakes only.
  - [x] 7.2 Check import graph, no model fetch or AI telemetry, no inherited adaptive flags, no extra draw on refusal. Pass property 10 and Gate A.

### Phase 3 — First minute

- [x] 8. [P0] Opening timeline. Depends on 2 6. R02 R04 R06 · D03.
  - [x] 8.1 Encode tick milestones, initial five positions, controlled feed, ring gate, cache fallbacks, auto-opening drift, paired lanes and boss reservation. Expose timeline facts for later systems.
  - [x] 8.2 Test each milestone at tick −1, exact and +1, pause on each boundary, no pickup, death and retry. Assert no overlap with ordinary director. Integration sign-off waits for 33.

### Phase 4 — Immediate combat

- [x] 9. [P0] Starter and credit ledger. Depends on 8. R04 R05 R06 R14 · D02 D03 D05.
  - [x] 9.1 Implement aim, spread, pickup, HP grace, stable damage ordering and source attribution. Guard generation reuse and kill duplication. Verify one-hit opening imps, range edge, no target, simultaneous pellet hits and death precedence.
- [x] 10. [P0] Offer gates. Depends on 9. R04 R06 R09 · D03 D05.
  - [x] 10.1 Implement six/eight costs, surplus carry, forced first choices, partner reservation, choice locking and ordinary cost curve. Exercise cap, empty pool, stale input, overflow and paused warnings. Pass energy part of property 5.

### Phase 5 — Transformation framework

- [ ] 11. [P0] Cue pipeline and anatomy rig. Depends on 6. R17 R18 R19 R20 · D02 D10.
  - [ ] 11.1 Build socket hierarchy, facing, core overlay, body pose sampling, layer priorities, reusable effects and reliable cue lane. Integrate existing render patterns without changing Classic textures.
  - [ ] 11.2 Inspect a moving base creature, simultaneous reveal, lost render frame and pause/resume. Verify the core, telegraph and face remain visible with four occupied sockets.
- [ ] 12. [P0] Reusable acquisition and reversal. Depends on 11 10. R06 R10 R18 R21 · D06 D10.
  - [ ] 12.1 Author spawn, acquire, level, major, borrow, expiry, injury and result timing. Distinguish gameplay scheduling from camera or audio. Test concurrent forms, no target and upgrade during a preview. Compare reduced and full motion hashes.

### Phase 6 — Avalanche mechanics

- [ ] 13. [P0] Geometry and safety. Depends on 9 11. R04 R07 R25 · D04.
  - [ ] 13.1 Implement world-space paths, swept collision, reachability search, edge projections, warning clock, reservation and downgrade. Stress slow movement, diagonal, arena edge, already committed hazards and recycled IDs. Pass property 4.
- [ ] 14. [P0] Core balls. Depends on 13. R04 R07 R18 R20 · D03 D04 D10.
  - [ ] 14.1 Build Avalanche, Glacier and Golden rolls, unique tracks, shadow, contact, pause and exit. Verify harmless lesson, one award per victim, ice strip, missed gold and boss resistance. Record three normal and three reduced passes.
- [ ] 15. [P1] Special balls. Depends on 14 33. R07 R15 R18 · D04 D09.
  - [ ] 15.1 Implement Explosive with child caps, Toxic with pool limits, Mimic with halt and lunge, Living with growth and miniboss. Capture every reveal. Test full pools, absorption and denied boss overlap.
- [ ] 16. [P1] Core absorption and combined counter tests. Depends on 14 20. R07 R09 R10 · D04 D05.
  - [ ] 16.1 Test deflect, split, ride and safe dismount, absorb, conversion and conflicting contacts. No infinite conversions, unexpected hostile offspring or lost player control. Verify the complete P1 ball group with 15 and 22.

### Phase 7 — Terrain and surprise

- [ ] 17. [P0] Drifts and shattering. Depends on 14 10. R04 R08 R18 R19 · D04 D05.
  - [ ] 17.1 Implement four clues, proximity, strike, crush, misses, guaranteed safe first cache and visible consequences. Trigger all open methods on one tick and verify one drop.
  - [ ] 17.2 Implement frozen status and bounded chain queue. Verify unique reward attribution, priority truncation, immune boss, two clusters and harmless ice fallback. Complete property 5.
- [ ] 18. [P1] Scenery. Depends on 17. R08 R19 · D04 D10.
  - [ ] 18.1 Add snowmen, signs and spire destruction, debris and troughs. Verify harmless fragments cannot hide hitboxes or consume reserved capacity.

### Phase 8 — Winter parts

- [ ] 19. [P0] Opening parts. Depends on 12 17. R06 R09 R17 R18 · D05.
  - [ ] 19.1 Author all five levels of Maw, Arms, Eye and Wings. Test bite angles, slam, bounce uniqueness and still versus moving attacks. Implement and test Maw conversion, Arms deflection, Eye splitting and Wings riding with safe dismount per D04 even when extra parts are disabled.
  - [ ] 19.2 For each of 20 cells capture idle, equip, attack and next level at phone scale. Test in combination and after anchor mirroring.
- [ ] 20. [P1] Additional parts. Depends on 19. R09 R18 · D05.
  - [ ] 20.1 Complete Tentacles, Core, Spine and Heart at every level. Verify grab release, rotating radius, piercing, shield expiry and repeated freeze. Capture the other 20 cells. Enable only with 16 and 22.

### Phase 9 — Legendary powers

- [ ] 21. [P0] First two fusions. Depends on 19. R04 R06 R10 R18 · D03 D06 D10.
  - [ ] 21.1 Implement permanent and borrowed Northern Lights and Abominable Beast, both partner orders, exact 25s gate, demonstration at tick offset 34 and 6s preview expiry. Verify all first and second choice paths and disconnected presentation.
  - [ ] 21.2 Review iris-to-sails beam transfer and jaw-to-fists body expansion separately. Test retained component attacks, visible crests and reversion after later upgrades.
- [ ] 22. [P1] Extended fusions. Depends on 20 16. R09 R10 R18 · D06.
  - [ ] 22.1 Build Snow Kraken, Absolute Zero and Whiteout. Exercise missing balls, simultaneous recipe thresholds, frozen chain cap and ride conflicts. Pass property 6 for every enabled recipe.
- [ ] 23. [P2] Secrets. Depends on 16 22 43. R11 R22 · D06.
  - [ ] 23.1 Test exact feat, near miss and duplicate award for Antlers, Bloom and Polar. Verify cosmetic-only changes and portrait persistence.

### Phase 10 — Combos

- [ ] 24. [P1] Combo ledger and effects. Depends on 17 12. R14 R18 R20 · D06.
  - [ ] 24.1 Implement five milestones, expiry, temporary buffs, best chain, escalating cues and giant form. Test 49→51, crossing all thresholds together, 179/180 ticks, elite and environmental attribution, cooldown, Tiny overlap and explosive descendants.

### Phase 11 — World events

- [ ] 25. [P0] Event lifecycle and three core events. Depends on 21. R12 R18 R20 · D08.
  - [ ] 25.1 Reserve channels, issue tells and badges, apply timed effects and unwind on expiry, boss, death and retry. Verify Apocalypse lane safety, Frozen Time projectile cleanup and Madness eligibility when both recipes are owned.
- [ ] 26. [P1] Remaining nine events. Depends on 25 24 32. R12 R14 R18 R19 · D08.
  - [ ] 26.1 Capture Tiny Terror, Giant Mutation and Midnight Aurora with full build, overlapping combo and expiry. Check aggregate stat caps.
  - [ ] 26.2 Capture Loot Blizzard, Icequake and The Snow Is Alive. Verify drop expiry, fissure path and double-open safety.
  - [ ] 26.3 Capture Great Escape, Mirror Monster and Monster Stampede. Verify lagged pursuit path, no recursive summons and only qualifying deaths count. Test every exit with a queued choice.

### Phase 12 — Encounter pacing

- [ ] 27. [P0] Rules director. Depends on 7 25. R07 R12 R13 R26 R27 · D07 D13.
  - [ ] 27.1 Wire phase timers, recent counters, candidate filters, seeded weights, reservations, ambient passes and fallback. Unit-test stillness, sustained success, low HP, repeated events, empty pool and near-boss windows.
  - [ ] 27.2 Prove reachability, spacing and no post-lock catch-up across 100+ seeds. Inspect diagnostic trace. Pass property 7 for each enabled manifest, rerun with 26 if selected.

### Phase 13 — Hostiles

- [ ] 28. [P0] Opening roster. Depends on 9 11. R04 R15 R18 · D03 D09.
  - [ ] 28.1 Implement imp, packed shambler, tunneller, stage weights and safe emergence. Verify visibility, hit timing, travel and retreat at density cap. Check shadows and contact tells on both backgrounds.
- [ ] 29. [P1] Special roster. Depends on 28. R15 R18 · D09.
  - [ ] 29.1 Add skater, puff and caller. Test each lock, retreat, projectile expiry, split ownership and no child reward loop.

### Phase 14 — Enemy transformations

- [ ] 30. [P0] Merges and elites. Depends on 28 17. R04 R15 R18 · D09 D10.
  - [ ] 30.1 Test tier-two seam pull and tier-three eye opening, telegraphed moves, crown unfold and token-free reward. Interrupt with freeze, separation, ball and simultaneous lethal hit. Confirm stable serial and award sum.

### Phase 15 — Encounter integration

- [ ] 31. [P0] Bind bosses and encounter slots. Depends on 27 30. R13 R15 R16 · D07 D09.
  - [ ] 31.1 Reserve entities and safe space, stop ambient hazards, transition out of event, restore ordinary cadence after retreat. Test 60/85/165/190/232/240/300s and forced low HP.
- [ ] 32. [P1] Mixed encounters. Depends on 31 29. R12 R15 R16 · D07 D09.
  - [ ] 32.1 Test late specials during boss arrival and defeat, dormant hazards and interrupted merges. Verify hostile projectile contrast against enlarged forms.

### Phase 16 — Bosses and playable run

- [ ] 33. [P0] Rimejaw and Gate B. Depends on 31. R02 R04 R16 R18 · D03 D09 D14.
  - [ ] 33.1 Implement emergence, charge, armour break, stun, reward, timeout. Capture a seamless 0–65s sequence with each starting part and one off-route preview. No unannounced damage.
  - [ ] 33.2 Pass property 3 and R02 targets against 2. Check first kill, first hit, first upgrade, bait and transformation visibility with unfamiliar players. Fix pacing before expanding scope.
- [ ] 34. [P0] Bellback and Frost Mother. Depends on 33. R16 R18 R28 · D09.
  - [ ] 34.1 Implement pylon mechanics, shoulder drums, three final silhouettes, interrupted casting, ball counterplay, dawn and kill endings. Test threshold overkill, simultaneous death, pause, timeout and victory credit.

### Phase 17 — Character art

- [ ] 35. [P0] Production readability pass. Depends on 34. R09 R10 R15 R16 R17 R18 · D10.
  - [ ] 35.1 Fill asset inventory for enabled roster. Inspect idle, locomotion, damage, recoil, all level changes, forms, boss phases and outcomes on the target phones. Run R18.4 recognition checks, fix and retest failures. Repeat after optional additions.
- [ ] 36. [P1] Secondary motion. Depends on 35. R17 R18 · D10.
  - [ ] 36.1 Add lagged tips, linked body joints, dynamic light response and reactions. Test mirrored combinations, occlusion and low motion replacement.

### Phase 18 — Atmosphere and audio

- [ ] 37. [P0] Contrast and cue mix. Depends on 12 14. R18 R19 R20 · D10 D11.
  - [ ] 37.1 Add snow layering, tracks, directional impact, warning priority, pickup scale and outcome sounds. Check voice starvation, mute, blocked playback, blur and reduced motion during maximum hazard load.
- [ ] 38. [P1] Weather and original music. Depends on 37 27. R19 R20 · D11 D12.
  - [ ] 38.1 Add layered weather, lights, sky and original licensed-for-use score. Test transitions, loop boundaries, peak mix, silence fallback and compressed size. Attach provenance.

### Phase 19 — Navigation and accessibility

- [ ] 39. [P0] HUD, cards and controls. Depends on 10 12 37. R03 R04 R06 R21 · D03 D11.
  - [ ] 39.1 Finish landing, contextual prompts, three-card previews, boss objective, form timers, safe-area layout, pause, options and keyboard focus. Verify effective touch sizes, drag release over a card, no double acceptance and menu resume inside a warning.
  - [ ] 39.2 Inspect portrait and wide, muted, grayscale, disabled shake, low effects and background restore. Show combo HUD only if 24 is enabled.

### Phase 20 — Balance

- [ ] 40. [P0] First-run and five-minute tuning. Depends on 34 35 39. R02 R04 R13 R16 R18 · D03 D07 D14.
  - [ ] 40.1 Compare candidates one variable at a time. Replay poor pickup, one-handed circle, idle and aggressive runs. Inspect lull durations, effect overlap, unavoidable hits, dead builds and boss completion. Re-run after any content change. Version accepted rules.

### Phase 21 — Results and score

- [ ] 41. [P0] Settlement. Depends on 34. R16 R22 R26 · D11.
  - [ ] 41.1 Calculate score from the unique ledger. Preserve last intact portrait, actual boss kills and earned discoveries. Verify terminal precedence, no after-death pickups and repeated completion callbacks.

### Phase 22 — Replay and collection

- [ ] 42. [P0] Results and instant retry. Depends on 41 39. R03 R22 R25 · D01 D11.
  - [ ] 42.1 Render breakdown, portrait, retry and title. Test repeated rapid tap, focus loss, stale scene listeners, new seed and zero Classic mutations.
- [ ] 43. [P2] Winter collection. Depends on 42 21. R11 R22 · D06 D11.
  - [ ] 43.1 Implement winter storage, silhouettes, partner hints, first survival and multi-recipe rewards. Test migration, future schema, duplicate settlements, offline retry, hidden content and no preview unlock. Require 22 for the three-recipe award.

### Phase 23 — Challenges and sharing

- [ ] 44. [P2] Daily and leaderboard. Depends on 42 7. R23 R26 R27 · D11 D13.
  - [ ] 44.1 Verify actual platform capabilities before enabling. Add separate date/claim/settlement path with practice fallback. Test UTC turnover, duplicate client, ambiguous claim, offline play and unsupported board. Never claim Classic daily.
- [ ] 45. [P2] Challenge card. Depends on 42. R22 R23 · D11.
  - [ ] 45.1 Validate versioned invitations, reproduce seed, render local card, handle user share, cancellation and malformed links. Confirm no automatic send or vote incentive.

### Phase 24 — Measurement

- [ ] 46. [P0] Local funnel and Gate C. Depends on 40 42. R02 R24 R28 · D11 D14.
  - [ ] 46.1 Timestamp and deduplicate local milestones. Distinguish background, quit, censored and death. Compare with recorded opening. Complete one cold win, one defeat and one uninterrupted retry on phone. Attach diagnostic results without identifiers.
- [ ] 47. [P2] Optional aggregates. Depends on 46. R24 R27 · D11.
  - [ ] 47.1 Review supported reporting and consent first. Test refusal, network failure and event minimization. Leave disabled if unsupported. Verify no machine-learning consumer.

### Phase 25 — Optimization

- [ ] 48. [P0] Mobile budgets. Depends on 46. R18 R19 R20 R25 · D12.
  - [ ] 48.1 Run peak swarm, simultaneous split, combo and fusion stress for enabled rows. Fill every pool artificially. Measure p95 and memory over ten retries, validate fallback order and warning visibility. Pass property 9. Inspect build size and atlas duplication.

### Phase 26 — Regression

- [ ] 49. [P0] Release matrix. Depends on 48 and all selected extras. R03 R18 R23 R25 R26 R27 R28 · D12 D13 D14.
  - [ ] 49.1 Run properties 1–10 including property 8 lifecycle and property 6 for P0. Exercise unsupported optional services even if disabled. Run npm test, npm run build and npm run check:size. Verify unchanged Classic golden results, terminal logs, AI isolation and no unrelated diffs.
  - [ ] 49.2 Smoke-test title, Classic, existing challenge, multiplayer entry and exit, then winter on desktop and supported mobile webviews. Verify touch, sound resume and overlay cropping. Document unavailable coverage honestly.

### Phase 27 — Submission readiness

- [ ] 50. [P0] Gate D. Depends on 49. R01 R02 R18 R28 · D10 D14.
  - [ ] 50.1 Assemble enabled rows, evidence per acceptance criterion, original art/audio rights, team credits, known issues, build identifier, owner approval and rollback instructions. Remove unsupported UI and run final smoke after cuts.
  - [ ] 50.2 Prepare owner checklist for private review first, public visibility verification, Winter Jam Creator Hub selection, submission confirmation before Jan 11 noon PT and monitoring through judging. Publication and entry are separate owner actions.

### Phase 28 — Deferred integration roadmap

- [ ] 51. [Deferred] Optional observation adapter. Depends on 50 and separate approval. R27 · D13.
  - [ ] 51.1 Map a versioned MLEE observation in a separate integration package, compare shadow recommendations offline and document latency, divergence and unsupported IDs. Verify original winter build runs without the package.
- [ ] 52. [Deferred] Controlled opt-in. Depends on 51. R13 R26 R27 · D13.
  - [ ] 52.1 Allow a validated event suggestion in casual experiments only after review. Replay accepted decisions without inference. Confirm no ranked impact, profile writes or model dependencies in the jam path. Gate each later tactic, composition, authored evolution or offer extension independently.

## Scope cuts

Keep all P0 tasks, their prerequisite tests and complete visual sequences. Remove P2 services and secrets first, then optional music and atmospheric extras, then extended encounters or the entire extra recipe group. Keep the four opening parts fully functional. Recompute content hash, hide removed rows, validate recipe reachability, rerun D14 and repeat release review. Never strip safety, legibility or the defining snow interactions to fit more content.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2"] },
    { "id": 2, "tasks": ["2.1", "3.1", "4.1"] },
    { "id": 3, "tasks": ["2.2", "4.2"] },
    { "id": 4, "tasks": ["5.1"] },
    { "id": 5, "tasks": ["5.2"] },
    { "id": 6, "tasks": ["6.1"] },
    { "id": 7, "tasks": ["6.2"] },
    { "id": 8, "tasks": ["7.1", "8.1", "11.1"] },
    { "id": 9, "tasks": ["7.2", "8.2", "11.2"] },
    { "id": 10, "tasks": ["9.1"] },
    { "id": 11, "tasks": ["10.1", "13.1", "28.1"] },
    { "id": 12, "tasks": ["12.1", "14.1", "29.1"] },
    { "id": 13, "tasks": ["17.1", "37.1"] },
    { "id": 14, "tasks": ["17.2", "39.1"] },
    { "id": 15, "tasks": ["18.1", "19.1", "24.1", "30.1", "39.2"] },
    { "id": 16, "tasks": ["19.2"] },
    { "id": 17, "tasks": ["20.1", "21.1"] },
    { "id": 18, "tasks": ["16.1", "21.2"] },
    { "id": 19, "tasks": ["22.1", "25.1"] },
    { "id": 20, "tasks": ["27.1"] },
    { "id": 21, "tasks": ["27.2"] },
    { "id": 22, "tasks": ["31.1", "38.1"] },
    { "id": 23, "tasks": ["32.1", "33.1"] },
    { "id": 24, "tasks": ["26.1", "33.2"] },
    { "id": 25, "tasks": ["15.1", "26.2", "34.1"] },
    { "id": 26, "tasks": ["26.3", "35.1", "41.1"] },
    { "id": 27, "tasks": ["36.1", "40.1", "42.1"] },
    { "id": 28, "tasks": ["43.1", "44.1", "45.1", "46.1"] },
    { "id": 29, "tasks": ["23.1", "47.1", "48.1"] },
    { "id": 30, "tasks": ["49.1"] },
    { "id": 31, "tasks": ["49.2"] },
    { "id": 32, "tasks": ["50.1"] },
    { "id": 33, "tasks": ["50.2"] },
    { "id": 34, "tasks": ["51.1"] },
    { "id": 35, "tasks": ["52.1"] }
  ]
}
```

## Notes

- Priorities: P0 is required for submission, P1 and P2 are optional groups, and Deferred is outside the jam.
- Follow each task's "Depends on" list. Some tasks depend on higher-numbered ones.
