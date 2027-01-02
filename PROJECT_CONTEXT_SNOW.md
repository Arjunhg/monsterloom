# Snowmageddon project context

Winter-only handoff. Read this and the [task plan](.kiro/specs/winter-jam-snowmageddon/tasks.md) before editing. The [requirements](.kiro/specs/winter-jam-snowmageddon/requirements.md) define acceptance and the [design](.kiro/specs/winter-jam-snowmageddon/design.md) defines tuning. Update here at each phase and playable checkpoint.

## Phase 0 · tasks 1–3 · audit and evidence

- Worktree 'current dir path', branch feat/snow-p00-baseline. Clean start from merged master 2759a3fc094f7e4ac90e34ddffc4611fdcdd88b1 (PR #25). No locally visible unmerged MLEE branch required. Confirm current checkout and status each session.
- Output is a headless test and winter documentation only. No new game mode, runtime edits, controls, visual captures, shared-file edits, golden updates, submission, commit or push. Owner handles Git and publication. Gate A still needs Phase 1 and 2.
- The game-snow directory selects Vite 5192 (strict) and RUN multiplayer helper 9003 in vite.config.ts. Reserve debugger 9482 or higher. MLEE uses Vite 5191, helper 9001 and debugger 9481. Never stop another agent's server. No server needed in Phase 0.
- Keep PROJECT_CONTEXT.md for Classic and PROJECT_CONTEXT_MLEE.md for MLEE. Future combined work can use PROJECT_CONTEXT_SNOW_MLEE.md after separate approval. Do not touch MLEE schemas, generated files, tests or profile data. Discuss changes to shared entry points, package configuration and scene layout before editing. Preserve existing title controls and allow room for later journal/reset actions. Future MLEE damage families may change shared signatures and golden set. Recheck adapters against the merged version and run its active fixtures without regenerating them.

### Inventory · 1.1

- src/main.ts registers Boot, Title, Game, HUD, Upgrade and Results. TitleScene consumes pending friend challenges, claims ranked daily or starts practice, starts normal play and handles duel client/room entry. Those paths set runMode and prepareMleeRun before restart. Preserve pending launch precedence, room polling and exit. Winter should route before Classic start into its own session.
- src/game/Session.ts owns the Classic Sim, meta bonuses, daily load and AI config. ResultsScene records pending daily before posting, tracks finishes, awards progression once, saves, shares cards and polls duels. Never call Classic settlement or daily claims from winter. Use PlatformService, never direct SDK access.
- Sim creates RunState from seed/config/bonuses and a disabled default RunConfig, creates context with null hooks and runs at 60 Hz. Current order is clock → player → observe → Blood Moon → encounter → spawn → boss → tactic → enemy AI → spatial index → separation → merge → abilities → mutations → projectiles → damage → Frenzy → contact → orbs → tokens → energy. Pauses stop stepping.
- The merged baseline already contains AI contracts, hooks, schemas and registry. Classic Sim transitively imports AI. Its disabled config and NULL_AI_HOOKS suffice for this Classic benchmark only. Winter core must stay independent. Never let dev ai/aiDebug flags, MLEE.defaultNormalMode or model availability set winter behaviour. No branch-only symbols used.
- Classic parity set p0 selected by tests/mlee/helpers/scripted.ts at this revision. Preserve it. Do not use the MLEE helper as a test dependency. Recheck ACTIVE_GOLDEN_SET after the other stream promotes p1.

### Verification · 1.2 and 2.1

Node 22.12.0, isolated npm ci from package-lock.json. Before edits npm test passed 389 tests with two skipped. npm run build passed (Vite 6.4.1, existing 534.99 kB main chunk warning). npm run check:size passed with relative paths. dist contained 681,262 bytes of 15,728,640, leaving 15,047,378 bytes (14.35 MiB). D12's provisional extra 4 MiB is inside that allowance. No claim about mobile runtime performance.

After the fixture was added the full suite with SNOW_BASELINE=1 passed 396 tests with two skipped. The standalone strict TypeScript check passed. No failing seeds.

Run from this worktree in PowerShell. The six expensive cases are opt-in. The summary unit test runs by default.

~~~powershell
$env:SNOW_BASELINE = '1'
try {
  npm.cmd test -- tests/winter/openingBaseline.test.ts --reporter=verbose --silent=false
} finally {
  Remove-Item Env:SNOW_BASELINE
}
node node_modules/typescript/bin/tsc --noEmit --strict --target ES2022 --module ESNext --moduleResolution bundler --skipLibCheck tests/winter/openingBaseline.test.ts src/vite-env.d.ts
~~~

### Opening evidence · 2.2

Classic only, fresh seeds 1–100 per row. First offer picked automatically, level before token. No bonus, no AI. Script uses independent seeded headings, circle turns at 1.2 radians/s. Trials clone the config, add evenly spaced imps and fire three 12-damage globs every 0.45s. Four, five and eight use respective radius/pickup pairs 280/140, 280/170 and 230/165. Continue to death or cutoff even after a choice. These are measurements of simulated inputs, not player retention.

Seconds shown as Q1 / median / Q3 using sorted ranks 25, 50, 75 across all 100, then missing count in parentheses. Dash means rank unreached. All runs killed at least one enemy. No mutation or Frenzy in any cohort (100 missing each). Death column gives actual deaths rather than missing count. Early hurt includes first damage through offer tick or observation end if no menu. No ties occurred.

| Cohort | Kill | First hit | Playable offer | Death quartiles | Deaths | Early hurt (without offer) |
|---|---|---|---|---|---:|---|
| Script 60s | 5.5/7.4/9.1 | 10.3/12.1/17.0 (0) | 27.1/32.0/40.0 (18) | 35.8/44.9/53.9 | 86 | 99 (18) |
| Idle 60s | 5.4/7.1/7.5 | 11.8/14.8/17.5 (0) | –/–/– (85) | 22.1/23.9/26.3 | 99 | 100 (85) |
| Circle 60s | 6.0/7.1/9.2 | 6.5/9.6/12.6 (0) | 26.6/35.6/50.3 (20) | 51.6/56.1/– | 65 | 100 (20) |
| Four 20s | 0.6/0.6/0.6 | –/–/– (98) | 15.5/18.6/– (38) | –/–/– | 0 | 1 (1) |
| Five 20s | 0.6/0.6/0.6 | –/–/– (91) | 7.6/11.2/15.4 (7) | –/–/– | 0 | 8 (0) |
| Eight 20s | 0.4/0.5/0.5 | 1.6/–/– (52) | 2.6/2.9/4.1 (2) | –/–/– | 0 | 41 (0) |

Historical first-level counts match. Idle seed 88 reached threshold on fatal tick 1801. Contact ends the run, OrbSystem still credits energy and EnergySystem suppresses the menu. Thus 16 idle thresholds but only 15 playable offers. Other cohorts match threshold and offer counts. Tick × SIM_STEP avoids accumulated-clock rounding near tenths. Prefer five for later D03 testing. It meets the exploratory timing and early-hit targets but seven runs still missed a choice. Test the real tutorial guarantees separately.

### Frozen Phase 0 scope · 3.1

- Candidate manifest snow-p0-a for [Snow Surprise](https://run.world/jams/). [Official rules](https://policy.run.world/winterjam-rules.html) §§1, 7–9 specify the themed work and entry window from Dec 17 2026 noon PT to Jan 11 2027 noon PT. Preserve dated original work and credit every team member. Reconfirm eligibility, live status and deadlines before release.
- Include independent 300s solo run, gated opening, starter, discoverable drifts, Avalanche/Glacier/Golden, Maw/Arms/Eye/Wings and their counters, Northern Lights/Abominable Beast, Apocalypse/Frozen Time/Mutation Madness, rules director, imps/shamblers/burrowers, merges, elites, Rimejaw/Bellback/Frost Mother, required anatomy and cues, accessibility, recap, retry and local metrics. No MLEE dependency. Optional content stays hidden until enabled and tested.
- No winter assets created yet. NOTICE.md identifies Arjun Sharma as project author, original procedural game art/audio under project MIT, separate RUN template terms in LICENSE-RUN.txt and separate brand rights. Check src/render/textures.ts and src/juice/AudioManager.ts for existing sources. Do not assume thumbnail rights. Record each new asset's author, source, permission, dimensions/duration and compressed weight before enabling. Confirm final contributor list with owner.
- No verified winter ranked board, atomic attempt service, invite route or aggregate reporting permission. Keep these off. Existing Classic features do not prove winter support. No live service calls in Phase 0.
- Owner releases only from reviewed merged master. List included modes, run tests/build/size, verify current known-good build and rollback path in RUN, then private smoke, public visibility and separate Creator Hub entry with confirmation. One shared RUN ID, coordinate private slot. PROJECT_CONTEXT.md records public v1.0.18 and private v1.0.19 historically. Neither is verified live here. Preserve a known-good merged artifact before release and restore through owner-approved release flow if needed. Commit 2759a3f is the tested local pre-winter source fallback, not a verified public release.

## Phase 1 · mode isolation · tasks 4 and 5

Branch feat/snow-p01-isolation based on 2ce724e (merged Phase 0, PR #26). Shared change limited to src/scenes/TitleScene.ts. No edits to MLEE, Classic data, save logic, fixtures or platform configuration.

- Run npm.cmd run dev -- --host 127.0.0.1 --port 5192 --strictPort and open http://127.0.0.1:5192/?snow=1. Tap Snowmageddon or press W. New session / R refreshes the seed. Back to title / Escape exits. Without the flag the title uses its existing controls. The preview is excluded from production. No winter combat or simulation yet.
- Task 4. Title waits for pending friend links and dynamically loads a separate WinterScene. Ignore stale launches after shutdown and block entry during modal panels. WinterSession owns generation, frozen rules and seed independently of Classic. Rejection keeps the title usable or presents Retry and Back. Keyboard cleanup on scene shutdown.
- Task 5. src/winter/data/catalog.ts builds separate minimal and complete inventories. Validate normal-only mode, critical texture, IDs, recipe partners, five levels, starting choices, numerical bounds and caps. Hash validated content and rules in stable key order. Only the minimal inventory is used in the preview. The full inventory describes future systems. Add real winter atlas requirements as assets land. Current mascot uses the existing player_body.
- Verification with SNOW_BASELINE=1 and npm.cmd test passed 425 tests, two skipped, including 29 new checks in tests/winter/catalog.test.ts and routing.test.ts. Standalone strict TypeScript check on these files passed. npm.cmd run build and npm.cmd run check:size passed at 0.65 MiB with the existing large-chunk warning. Confirmed no snow-preview, Snowmageddon or Winter session ready in production JS. git diff --check passed.
- Browser smoke at 1280×720 verified winter entry, retry, return to title and Start Night with 100 HP and 9:00. Rechecked lazy loading at 725×650 and observed new seed 1442963633 → 3242196140. Headless checks cover disabled title, launch priority, delayed loads, ranked/practice, challenge and duel dispatch before and after winter using FakePlatform and a stubbed duel transport. Live multiplayer, RUN account and physical phone checks remain for later device testing.

## Phase 2 · deterministic core · tasks 6 and 7 · Gate A

Branch feat/snow-p02-deterministic-core from aff9f1c (PR #28). Only winter code, tests and handoff files changed. No Classic or MLEE edits and no new dependencies.

- WinterSession now constructs a fresh WinterRun from approved rules and the selected seed. In the preview at http://127.0.0.1:5192/?snow=1 drag above the controls or use WASD/arrows. The camera follows the centred monster against world-space snow. P toggles pause, blur clears input and requires explicit resume, R retries, Escape exits. The 5-minute clock is real simulation time. No enemies, attacks or actual upgrade menus yet.
- src/winter/core/WinterRun.ts owns fixed 60 Hz ticks, the 720×1560 player-centred view, quantized inputs, nested pause reasons, accepted choices, terminal ordering and fact batches. Render time debt stays outside state hashes. Entity slots in Entities.ts use generation checks and stable creation serials. Attach future authored systems inside the run. Keep the scene a consumer of views and facts.
- determinism.ts derives seven independent streams via UTF-8 FNV-1a and SeededRNG (zero hash maps to 1). Seed 42, snow-1, first unsigned draws in spawn/drops/offers/events/lanes/bosses/secrets order are 803467759, 481239862, 3307093092, 4055385320, 2627324695, 3173788085, 114852742. No AI stream. recording() captures commands, boundary requests, checkpoints, recent decisions and final hash. firstDivergence compares two recordings in lockstep. When adding automatic offers and decisions, do not feed them twice on replay.
- policy.ts makes frozen schema-1 observations and stable weighted choices using one pre-drawn event roll even on empty eligibility. Jam composition never accepts an external provider. Only unit tests exercise the optional proposal seam. Recheck safety with executable() before future event application. Scheduling belongs to later phases. No models, training or network calls.
- tests/winter/core.test.ts covers D14 properties 1, 2 and 10 with 100 generated cases each. Full-length runs matched all 300 checkpoints through tick 18000 at 30, 60 and 120 Hz. A changed choice was located at tick 60. Additional checks cover nested pauses, capped queued offers, slot recycling, terminal ties, overflow debt and first draws. boundary.test.ts checks transitive imports. routing.test.ts checks scene cleanup with a fake host.
- Browser smoke at 725×650 verified keyboard movement, drag, pause at 4:56, resume, new session at 5:00 with a fresh seed, and return to the original menu. Physical phone, live RUN services and later combat remain unverified.
- Verification from game-snow with SNOW_BASELINE=1 and npm.cmd test passed 471 tests with 2 skipped. Standalone strict TypeScript checks on core, boundary and routing tests passed. npm.cmd run build and npm.cmd run check:size passed at 0.65 MiB. Existing Vite >500 kB main chunk warning remains. No failing seeds.

## Phase 3 · task 8 · first-minute timeline

Branch feat/snow-p03-first-minute from b8036f9 (merged master). Only winter core, tests and handoff files changed. No shared files, MLEE, dependencies or fixture edits.

- Opening.ts stages tick zero before aim. WinterRun calls scheduleOpening before movement and settleOpening after collection and terminal arbitration. Opening state, handles, feed carry and spawn draws participate in hashes. Reliable cues include target generations, world coordinates, headings in radians, expiry and locked lane data where applicable. Presentation may drain facts without affecting gameplay.
- Tick log for a stationary no-pickup run (seed 42, 60 Hz): five imps at 0, alternating feed 180/270/360/450, ridge 300, window 480, pull 660, cache +6 and pack 720, harmless lane 780→900, ring 1080→1200, second window 1260, cache +8 at 1440, fusion check 1500, crest 1680, gold 1860, ordinary offers 1920, missed drift 2220→2280 (+6), paired tracks 2400→2520 and 2580→2700, quarter traffic 3000, shadow 3120, crack 3360, Rimejaw and tell 3600. Boss timeout 5100, ordinary director eligible 5400.
- D03 feed uses [3,8) then scripted encounters until D09 budget starts at 25s. Teaching pack tracks movement during its staging second only. Paired tracks reserve both world X coordinates at 40s with 168 units clear after expansion. Later hazard systems must recheck safety, handle offscreen warnings and transfer active lane ownership on entry. No ball collision, shatter or damage yet.
- Task 10 must debit the first two costs and increment opening.paid by the spend. Until then caches top up to cumulative 6/14 and do not force a menu. No automatic choice. Task 17 must share the gold drift release across other triggers. Task 27 must consult ordinaryDirectorAllowed before scheduling, keeping decide as a policy primitive. Later actors and boss logic consume these spawn refs and cues without duplicating spawns.
- Preview controls and appearance unchanged from Phase 2. No new rendering, audio or browser evidence this phase. Task 33 integration and Gate B remain open. Death test injects lethal HP before a cache until combat exists.
- Verification: SNOW_BASELINE=1 with npm.cmd test passed 481 tests (2 skipped), including 10 new opening tests. Strict standalone TypeScript check on tests/winter/opening.test.ts, npm.cmd run build and npm.cmd run check:size passed (0.65 MB). Existing Vite main chunk warning above 500 kB remains. No failing seeds.

## Phase 4 · tasks 9–10 · immediate combat and offer gates

Branch feat/snow-p04-immediate-combat from 33bdc96 (PR #43, includes P1 fixtures from b124983). MLEE paused. Winter-only changes, no shared code, packages, fixtures or release changes.

### Post-P1 Classic reference

SNOW_BASELINE=1 rerun with the Phase 0 harness and seeds 1–100 per cohort. Same column conventions and cutoffs as Phase 0. These are Classic simulations, not winter playtests. No mutation, Frenzy or early damage ties in any cohort. Idle seed 88 crossed the threshold on its fatal tick (1801) without a menu.

| Cohort | Kill | Hurt | Offer | Death | Deaths | Early hurt (no offer) |
|---|---|---|---|---|---|---|
| Script 60s | 5.5/7.4/9.1 | 10.3/12.1/17.0 (0) | 27.1/32.0/40.0 (18) | 35.6/46.4/53.4 | 85 | 99 (18) |
| Idle 60s | 5.4/7.1/7.5 | 11.8/14.8/17.5 (0) | –/–/– (85) | 22.1/23.9/26.2 | 99 | 100 (85) |
| Circle 60s | 6.0/7.1/9.2 | 6.5/9.6/12.6 (0) | 26.6/35.6/50.3 (20) | 51.6/56.6/– | 63 | 100 (20) |
| Four 20s | 0.6/0.6/0.6 | –/–/– (98) | 15.5/18.6/– (38) | –/–/– | 0 | 1 (1) |
| Five 20s | 0.6/0.6/0.6 | –/–/– (91) | 7.6/11.2/15.4 (7) | –/–/– | 0 | 8 (0) |
| Eight 20s | 0.4/0.5/0.5 | 1.6/–/– (54) | 2.6/2.9/4.1 (2) | –/–/– | 0 | 41 (0) |

First-offer medians stayed unchanged. Script deaths fell from 86 to 85 and circle deaths from 65 to 63. Retain Phase 0 above as the pre-P1 comparison. Both active p1 and legacy p0 replay sets passed without regeneration.

### Implementation and evidence

- Combat.ts stages the first volley at tick 0 and repeats every 27 ticks. Seed 42 stationary first hit at tick 43. Three 12-damage pellets, ±10 degrees, range 420, speed 360. Relative swept contact resolves by impact fraction then serial within starter priority. Generation checks protect projectile and target reuse. Only surviving contact can hurt the player after 90 ticks, then 30 ticks of protection. Basic pursuit waits one second for staging. Enemy radii are preview tuning (16/22/19/46). Replace pursuit and special/boss behaviours when their actors land.
- Kill records carry target serial, tick, source generation, stable ability and family id. Winter family order mirrors P1 physical/venom/flame/frost/shock without importing Classic tables. Add explicit priorities when other sources arrive. Over-cap drops merge into the nearest existing orb. Pickup radius 170, speed 420. Treat reachable at 11s as one second of travel (420 units). End arbitration precedes cache and offer resolution.
- Offers.ts uses only the offers stream. The first two debits reserve 6 and 8, ignoring any surplus until the next gate. Ordinary costs start at 10, increase by 2 up to 32, with 240 ticks between menus. Scheduled lane locks currently hold until entry + 30 ticks. Replace entry with actual impact clearance in Phase 6. Menus freeze active ticks. Record player selections only for generated menus. Explicit queueOffer requests remain replayable. Four sockets, L5 maximum, partner priority, full-build heal or points.
- Local-only preview http://127.0.0.1:5192/?snow=1. Select Snowmageddon, move via drag or WASD/arrows, tap or use 1–3, P pauses, R retries, Escape exits. Temporary combat markers and part level readout. Parts install and level, their attacks, full card previews, animated anatomy and fusions are later work. No public or private release yet. Use reviewed merged master for any eventual release.
- Chrome desktop showed the first and second menus around 11s and 23s. Selected Aurora Eye by keyboard and Blizzard Wings by pointer. Verified displayed pair and no console errors. Chrome 360×780 checked title access, drag, opening volley, energy, card fit, Maw selection and pause. No physical phone run, audio or motion comparison, or video capture. This phase adds no audio or camera effects.
- Phase 3 opening tests isolate the scheduler with combat and generated offer checks mocked. Live combat.test.ts covers both windows, no-pickup boundary, stale choices, damage and property 5 energy (100 cases). The full 30/60/120 Hz dawn replay now selects offers explicitly and allows 30s for three five-minute simulations.
- Verification from game-snow with SNOW_BASELINE=1 and npm.cmd test: 580 passed, 2 skipped (optional recording and schema writers). Standalone strict TypeScript checks passed for combat, core, opening and routing tests. npm.cmd run build and npm.cmd run check:size passed at 0.67 MB with the existing Vite chunk warning. No failing seeds.

## Next

After review and merge, Phase 5 tasks 11–12 cover the transformation framework. Keep the entry dev-only until a complete playable release is reviewed. No deployment, publishing or Jam submission without owner action.
