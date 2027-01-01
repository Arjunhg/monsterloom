# Requirements Document

## Introduction

This spec covers v6 of Monsterloom (Monster Mash Survivor): the **Monsterloom Living Ecosystem Engine (MLEE)**. The jam is over, so the game is no longer limited to the jam theme or to RUN's constraints. The main goals of v4 are in-depth machine learning practice and a strong portfolio project. The game must stay playable throughout.

MLEE is an intelligence layer around the existing TypeScript simulation. It has five layers:

1. **Perception**: gameplay observation (telemetry), plus a headless simulation runner and bot players that generate training data.
2. **Intelligence**: player profiling and threat prediction trained in Python.
3. **Evolution**: enemy species that adapt to the damage the player deals, across nights.
4. **Encounter**: an encounter director and tactical AI for elites and the boss, including learned (RL) policies.
5. **Memory and narrative**: persistent player and world history, a species journal, and generated lore.

The original spec (`.kiro/specs/monster-mash-survivor/`) stays as the record of the shipped game: v1–v3, the v4 thrill pack (Frenzy, Blood Moon, Achievements) and v5 Duel Night. v6 builds on that code.

### Agreed decisions

- **Python is the training lab, TypeScript runs the game.** The shipped browser game never calls Python. Python trains models and exports small, versioned artifacts that TypeScript evaluates.
- **The simulation stays the single authority.** AI layers choose from allowed actions, intents and trait catalogues. They never write arbitrary stats into the simulation.
- **World scope: per-player first, shared later.** Each player's world evolves from their own nights and is saved in their own storage. Data formats are designed so a shared, server-run world can be added in a later phase.
- **Data: bots in the real simulation first, humans to validate.** Python drives the real TypeScript simulation through a Node process, so there is one set of game rules. Real playtest telemetry is used to measure how well bots resemble humans.
- **Narrative: templates first, own model later.** Templated lore ships first and is always the fallback. A fine-tuned small language model with retrieval comes later and runs as a local service or in a desktop build.
- **The browser game stays deployable to RUN**, with small exported models and with every server feature switched off.
- **Competitive modes stay fair.** Daily ranked, daily practice, challenge and duel runs use the baseline AI with no adaptation and a frozen world.
- **Game content can change.** New damage types, body parts, mutations and enemies, and theme changes, are allowed when they serve the ML work. Each change must keep the game playable and the existing tests green, or update them deliberately.
- **A desktop build is a later option, not a v4 goal.** v4 keeps the simulation and model runtime independent of the browser so a desktop wrapper can be added without a rewrite.

### Phases

Each requirement is tagged with the phase that delivers it. Phases are ordered by dependency.

- **[P0] Foundation**: AI contracts, run configuration, model registry, AI-off parity.
- **[P1] Damage families**: elemental damage types and resistances.
- **[P2] Telemetry**: Perception layer data collection.
- **[P3] Headless runner and bots**: fast simulation outside Phaser, scripted bots, Python bridge, Gymnasium environments.
- **[P4] Python ML lab**: project setup, data pipeline, experiment tracking.
- **[P5] Intelligence**: player profiler and threat predictor.
- **[P6] Evolution**: species genomes, between-night evolution, offline trait search.
- **[P7] Encounter**: encounter director, bandit selection, utility AI tactics.
- **[P8] Memory and narrative**: persistence, species journal, templated lore, then the language model.
- **[P9] Reinforcement learning**: PPO and multi-agent policies, RL player agent.
- **[P10] Shared world** (later): server-run ecosystem.
- **[All]**: cross-cutting requirements (evaluation, performance, documentation).

## Glossary

- **Sim**: The existing deterministic TypeScript simulation in `src/sim/` (fixed 1/60 s step, seeded RNG streams).
- **MLEE**: The Monsterloom Living Ecosystem Engine, the intelligence layer described in this spec.
- **AI_Mode**: How MLEE behaves in a run: `disabled` (baseline game), `observe` (collects data and runs models in shadow mode, with no gameplay effect) or `adaptive` (decisions affect gameplay).
- **Run_Config**: The per-run AI settings derived from the run mode (normal, daily ranked, daily practice, challenge, duel).
- **Competitive_Mode**: Daily ranked, daily practice, challenge or duel.
- **Damage_Family**: A category of damage, such as physical, venom, flame, frost or shock. Every ability's damage belongs to one family.
- **Resistance**: A bounded fraction by which an enemy reduces damage of one Damage_Family.
- **Telemetry_Event**: A structured, schema-versioned record of something that happened in a run.
- **Run_Summary**: An aggregate record of a whole run (outcome, build, damage by family, kills by species, and so on).
- **Headless_Runner**: A Node program that runs the Sim without Phaser, faster than real time.
- **Bot**: A program that produces player input for the Sim. A scripted bot follows fixed rules; an RL bot uses a trained policy.
- **Sim_Bridge**: The interface through which Python starts, steps and observes Headless_Runner instances.
- **Model_Artifact**: A versioned file exported from Python (for example cluster centroids, a tree ensemble or small network weights) with a manifest describing inputs, outputs, schema version and checksum.
- **Model_Registry**: The TypeScript component that loads, validates and serves Model_Artifacts and falls back when they are missing or invalid.
- **Shadow_Mode**: Running a model and logging its outputs without letting them affect gameplay.
- **Player_Profile**: A persistent, per-player record of play-style scores and skill estimates.
- **Play_Window**: A fixed-length slice of a run (default 30 s) used as one sample for player profiling.
- **Threat_Score**: The predicted probability that the player enters a critical state (low health or death) within the next window.
- **Species**: An enemy type together with its current evolved traits in a player's world.
- **Genome**: The bounded trait values of a Species (resistances, speed, health, behaviour tendencies).
- **Trait_Catalogue**: The authored, validated list of traits and limits that a Genome may use.
- **Generation**: One evolution step of a player's world, applied between nights.
- **Evolution_Pressure**: Accumulated evidence of what a Species faced in a night (damage taken by family, deaths, survival time).
- **World_State**: The persistent per-player ecosystem: all Species Genomes, the generation number and history.
- **Encounter_Intent**: A named high-level encounter plan (for example standard horde, elite hunt, ambush, recovery window) with predefined limits.
- **Encounter_Director**: The component that chooses Encounter_Intents and passes bounded spawn weights to the existing Spawn_Director.
- **Tactic**: A high-level enemy decision (pursue, strafe, flank, retreat, spread, feint, coordinate) that existing movement code executes.
- **Species_Journal**: An in-game screen that shows each Species' traits, generation and history.
- **Lore_Generator**: The component that turns World_State history into readable text, by template or by language model.
- **Bot_Human_Gap**: Measured differences between bot and human play on the same features.

## Requirements

### Requirement 1: AI foundation and run configuration [P0]

**User Story:** As the developer, I want every AI feature behind one configuration and contract layer, so that I can add models without destabilizing the game.

#### Acceptance Criteria

1. THE MLEE SHALL define typed contracts for AI_Mode, Run_Config, decisions (Tactic, Encounter_Intent, Genome application) and Model_Artifact manifests in one module under `src/ai/`.
2. WHEN a run starts, THE Game SHALL derive the Run_Config from the run mode before the Sim restarts.
3. WHEN the run mode is a Competitive_Mode, THE Run_Config SHALL disable player adaptation, evolution application, learned tactics and encounter personalization, and SHALL freeze the World_State.
4. WHEN AI_Mode is `disabled`, THE Sim SHALL produce the same state as the pre-v4 game for the same seed and inputs.
5. WHEN a new run starts, THE Sim SHALL reset all run-scoped AI state, and SHALL NOT reset the Player_Profile or World_State.
6. THE MLEE SHALL consume random numbers only from the Sim's `ai` stream, so that spawn, drop and upgrade sequences are unchanged by AI decisions.
7. THE Game SHALL provide a developer URL flag that sets AI_Mode and shows an AI debug overlay.

### Requirement 2: Model registry and safe fallback [P0]

**User Story:** As the developer, I want models to load and validate safely, so that a missing or broken model never stops the game.

#### Acceptance Criteria

1. THE Model_Registry SHALL load Model_Artifacts asynchronously, outside the fixed-step loop.
2. WHEN a Model_Artifact is loaded, THE Model_Registry SHALL verify its checksum, schema version, input field order and model API version (the game-model contract version, independent of release numbers).
3. IF a Model_Artifact is missing, invalid or incompatible, THEN THE Model_Registry SHALL log the reason and serve the rule-based fallback for that feature.
4. THE Model_Registry SHALL evaluate models synchronously within a per-call time budget defined in config, and SHALL never await inside a Sim step.
5. THE Game SHALL stay fully playable when no Model_Artifact is available.
6. THE model runtime SHALL depend on no browser-only API, so it can run in the Headless_Runner and in a future desktop build.

### Requirement 3: Damage families and resistances [P1]

**User Story:** As a player, I want attacks to have elemental types, so that what I build matters and monsters have something to adapt to.

#### Acceptance Criteria

1. THE Game SHALL define at least five Damage_Families in config, including physical and at least four elemental families (for example venom, flame, frost, shock).
2. THE Game SHALL assign every ability's damage to exactly one Damage_Family, including existing body parts and mutations.
3. THE Game SHALL add new body parts or mutations as needed so that every Damage_Family is reachable in a normal run.
4. THE Sim SHALL carry the Damage_Family and source ability on every damage instance through damage resolution.
5. WHEN an enemy with a Resistance takes damage of that family, THE Sim SHALL reduce the damage by the Resistance value, bounded by a configured maximum below 1.
6. THE Game SHALL show which family a hit belongs to, through colour or effect, and SHALL show enemy resistances visually.
7. THE config validator SHALL reject a body part, mutation or enemy that references an unknown Damage_Family.
8. WHEN AI_Mode is `disabled` and no enemy has a Resistance, THE damage totals for a seeded run SHALL be unchanged apart from deliberate new content.

### Requirement 4: Gameplay telemetry [P2]

**User Story:** As an ML practitioner, I want structured data about each run, so that I can train and evaluate models.

#### Acceptance Criteria

1. THE MLEE SHALL record Telemetry_Events for enemy hits (with Damage_Family and source), kills (species, lifetime, cause), player damage, level-ups, upgrade offers (all offered options and the chosen one, including rerolls and bans), mutations, merges, swarm events, boss events, Frenzy windows, Blood Moon surges and run end.
2. THE MLEE SHALL sample player state (position, velocity, health ratio, nearby enemy density, dash use) at a configurable rate, 2 Hz by default.
3. THE MLEE SHALL aggregate species exposure and spawns into counters rather than one event per spawn.
4. WHEN a run ends, THE MLEE SHALL produce a Run_Summary.
5. THE telemetry schema SHALL be versioned and defined once, with matching TypeScript types and Python schemas checked by tests on both sides.
6. THE telemetry recorder SHALL NOT change Sim state or consume any Sim RNG stream.
7. THE telemetry recorder SHALL make no per-frame unbounded allocations, and SHALL report EventBus overflow in the Run_Summary.
8. WHERE the developer flag is set, THE Game SHALL let the user export the run's telemetry as a JSONL file.
9. THE MLEE SHALL record no personal information, and SHALL collect human telemetry for training only after the player opts in.

### Requirement 5: Headless runner [P3]

**User Story:** As an ML practitioner, I want to run the real simulation without a browser, faster than real time, so that I can generate data and train agents.

#### Acceptance Criteria

1. THE Headless_Runner SHALL run the same Sim code as the game, with no Phaser or DOM dependency.
2. THE Headless_Runner SHALL accept a seed, Run_Config, World_State, Bot and run length, and SHALL output telemetry and a Run_Summary.
3. WHEN given the same seed, inputs, Run_Config and World_State, THE Headless_Runner SHALL produce the same Run_Summary as the browser game.
4. THE Headless_Runner SHALL run many simulations in parallel processes.
5. THE Headless_Runner SHALL reach a throughput target defined in the design (simulated seconds per wall-clock second per process), measured by a benchmark script.
6. A parity test SHALL compare a seeded run in the Headless_Runner with the same run in the browser build.

### Requirement 6: Bots [P3]

**User Story:** As an ML practitioner, I want bots with distinct play styles, so that I have varied, labelled training data before real players exist.

#### Acceptance Criteria

1. THE MLEE SHALL provide at least five scripted Bots with distinct play styles (for example kiter, tank, orb collector, aggressive diver, random) and a fixed upgrade-picking strategy each.
2. THE Bots SHALL produce input only through the same input interface a human uses (movement vector, dash, upgrade choice).
3. THE Bots SHALL be configurable with a skill parameter that adds reaction delay and aim noise.
4. Each Bot's style label SHALL be recorded in its telemetry, so it can serve as ground truth for profiler evaluation.
5. THE MLEE SHALL report the Bot_Human_Gap on profiling features, using human playtest telemetry when available.

### Requirement 7: Python bridge and Gymnasium environments [P3]

**User Story:** As an ML practitioner, I want Python to control the real simulation, so that RL and evolution experiments use the true game rules.

#### Acceptance Criteria

1. THE Sim_Bridge SHALL let Python start, reset, step (for a configurable number of ticks per call) and observe Headless_Runner instances.
2. THE MLEE SHALL provide a Gymnasium environment in which the agent controls the player.
3. THE MLEE SHALL provide a Gymnasium environment in which the agent chooses Tactics for one elite or the boss, with the player driven by a Bot.
4. THE environments SHALL expose observation and action spaces generated from the shared schema, and SHALL apply action masks for invalid actions.
5. THE environments SHALL support vectorized execution across several processes.
6. THE environments SHALL pass the Gymnasium environment checker.
7. IF a Headless_Runner process crashes or stalls, THEN THE Sim_Bridge SHALL restart it and report the episode as truncated.

### Requirement 8: Python ML lab [P4]

**User Story:** As an ML practitioner, I want a clean, reproducible Python project, so that every experiment and model can be traced and repeated.

#### Acceptance Criteria

1. THE repository SHALL contain an `ml/` Python project with pinned dependencies, a README and a test suite.
2. THE ML lab SHALL import JSONL telemetry, validate it against the shared schema, and reject or quarantine invalid records with a report.
3. THE ML lab SHALL version datasets with a manifest (source, bot mix, seeds, game version, schema version, row counts).
4. THE ML lab SHALL track every training run (parameters, dataset version, metrics, artifacts) with an experiment tracker.
5. THE ML lab SHALL fix random seeds, so that re-running a training script on the same dataset reproduces the same metrics within a stated tolerance.
6. THE ML lab SHALL split data by run or by player, never by random window, to avoid leakage.
7. THE ML lab SHALL export Model_Artifacts with the manifest required by Requirement 2.
8. THE ML lab SHALL produce a model card for each shipped model (purpose, data, metrics, limits).

### Requirement 9: Player profiler [P5]

**User Story:** As a player, I want the game to recognize how I play, so that the world responds to my style.

#### Acceptance Criteria

1. THE ML lab SHALL compute normalized features per Play_Window (for example mobility, stationary ratio, average enemy distance, damage share by Damage_Family, dash rate, risk exposure).
2. THE ML lab SHALL discover play styles with unsupervised methods (at least K-Means and a Gaussian Mixture Model), choosing the number of styles by documented metrics and interpretability rather than a fixed count.
3. THE ML lab SHALL evaluate the profiler against Bot style labels and report the agreement.
4. THE Game SHALL evaluate the exported profiler in TypeScript, and a parity test SHALL show that TypeScript and Python give the same scores for the same inputs within a tolerance.
5. THE Player_Profile SHALL store soft membership scores per play style, smoothed across runs, and SHALL NOT change style from a single Play_Window.
6. WHERE the developer flag is set, THE debug overlay SHALL show the live play-style scores.

### Requirement 10: Threat predictor [P5]

**User Story:** As the developer, I want a calibrated estimate of how much danger the player is in, so that the encounter director can pace the night.

#### Acceptance Criteria

1. THE ML lab SHALL train a gradient-boosted tree model (XGBoost or LightGBM) that predicts the Threat_Score from features available at prediction time only.
2. THE ML lab SHALL report PR-AUC, ROC-AUC, Brier score and a calibration curve on a held-out split, and SHALL compare them with a simple rule-based baseline.
3. THE ML lab SHALL report metrics per play style and per Bot, so weaknesses on a subgroup are visible.
4. THE Game SHALL evaluate the exported model in TypeScript at a scheduled interval, not every tick.
5. THE Threat_Score SHALL first run in Shadow_Mode, and SHALL affect gameplay only after its shadow results are reviewed.
6. THE Threat_Score SHALL be an input to the Encounter_Director only, and SHALL never change damage, health or caps directly.

### Requirement 11: Species genomes and the trait catalogue [P6]

**User Story:** As a player, I want monster species to change over nights in ways I can see and counter, so that my world feels alive.

#### Acceptance Criteria

1. THE Game SHALL define a Trait_Catalogue in config listing each allowed trait (Resistances per Damage_Family, speed, health, size, behaviour tendencies), with per-trait bounds and maximum change per Generation.
2. THE config validator SHALL reject a Genome or catalogue entry outside its bounds.
3. WHEN an enemy spawns in a normal run, THE Sim SHALL apply its Species Genome as bounded modifiers over the base enemy definition, and SHALL never modify the base definition.
4. Each Species SHALL keep a recognizable base identity (sprite, core behaviour), and evolved traits SHALL be shown visually (tint, overlay or effect per Resistance).
5. THE World_State SHALL cap total trait strength per Species, so that no Species becomes immune to the player's damage.
6. Each trait SHALL have a counterplay: for every Resistance there SHALL be at least one other Damage_Family that the Species does not resist.

### Requirement 12: Between-night evolution [P6]

**User Story:** As a player, I want my choices last night to shape tonight's monsters, so that I have to adapt my builds.

#### Acceptance Criteria

1. THE Sim SHALL accumulate Evolution_Pressure per Species during a normal run: damage taken by Damage_Family, deaths, survival time and damage dealt to the player.
2. WHEN a normal run ends, THE MLEE SHALL compute the next Generation from the World_State and the night's Evolution_Pressure, using a seeded evolutionary algorithm with selection, mutation and a diversity term.
3. THE evolution step SHALL change traits gradually, with a threshold of pressure required before a trait changes and the per-Generation limits from the Trait_Catalogue.
4. THE evolution step SHALL run after the run ends, never during a Sim step.
5. THE MLEE SHALL keep the World_State across sessions in per-player storage, versioned with migrations.
6. THE player SHALL be able to reset their World_State from the game.
7. WHEN the run mode is a Competitive_Mode, THE MLEE SHALL neither apply nor update the World_State.

### Requirement 13: Offline evolution research [P6]

**User Story:** As an ML practitioner, I want to search the trait space offline, so that the shipped catalogue and evolution settings produce fun, varied and fair species.

#### Acceptance Criteria

1. THE ML lab SHALL run a quality-diversity search (MAP-Elites) over Genomes using the Headless_Runner and Bots to score them.
2. THE ML lab SHALL compare MAP-Elites with at least one other optimizer (a genetic algorithm or CMA-ES) on the same budget and report the results.
3. THE fitness SHALL reward challenge and diversity, and SHALL penalize runs the Bots cannot win at any build and Species that remove all counterplay.
4. THE ML lab SHALL simulate many consecutive Generations per Bot and report whether species diversity holds, whether win rates stay within a target band, and whether any trait dominates.
5. THE results SHALL update the Trait_Catalogue and evolution settings only through reviewed config changes.

### Requirement 14: Encounter director [P7]

**User Story:** As a player, I want the night's pacing to respond to how I'm doing, so that every run feels different without feeling rigged.

#### Acceptance Criteria

1. THE Game SHALL define a set of Encounter_Intents in config, each with allowed enemy compositions, intensity limits and duration.
2. THE Encounter_Director SHALL choose an Encounter_Intent at scheduled decision points, using the Threat_Score, Player_Profile and recent intent history.
3. THE Encounter_Director SHALL influence only the weights of enemy types already eligible in the Spawn_Director, and SHALL NOT bypass spawn credits, active caps, stage pools or elite rules.
4. THE Encounter_Director SHALL use a contextual bandit (Thompson Sampling) that learns which intents keep the player in a target challenge band, with an exploration floor and a rule that the same intent cannot repeat beyond a configured limit.
5. THE bandit's reward SHALL be defined in the design, and SHALL NOT reward player death or session length.
6. THE bandit SHALL be pre-trained offline against Bots and SHALL update online only within a normal run's bounded memory.
7. WHEN the run mode is a Competitive_Mode, THE Encounter_Director SHALL use the baseline spawn behaviour.

### Requirement 15: Tactical AI for elites and the boss [P7]

**User Story:** As a player, I want elites and the boss to react to how I fight, so that they feel like opponents rather than scripts.

#### Acceptance Criteria

1. THE Sim SHALL store Tactic state per enemy in new fields, without reusing the existing behaviour state fields.
2. THE MLEE SHALL select Tactics only for elites, witches and the boss, and ordinary enemies SHALL keep their existing behaviours.
3. THE first Tactic selector SHALL be utility-based, with scores that use distance, health, the player's movement pattern and Player_Profile.
4. THE Tactic selector SHALL re-evaluate at a configured interval with hysteresis, so that enemies don't switch Tactics every tick.
5. THE boss SHALL keep its existing state machine and telegraphs. Tactics SHALL choose among its eligible attacks, and every attack SHALL keep its telegraph and cooldown.
6. THE Game SHALL make Tactics readable to the player (for example a flanking elite shows a distinct pose or trail).

### Requirement 16: Persistent memory [P8]

**User Story:** As a player, I want my world to remember my nights, so that progress and history carry over between sessions.

#### Acceptance Criteria

1. THE MLEE SHALL store the Player_Profile and World_State under their own versioned storage keys, separate from meta progression.
2. WHEN stored data fails validation, THE MLEE SHALL fall back to a default state without overwriting the stored data, as meta progression does today.
3. THE World_State history SHALL be bounded in size (for example the last N Generations in full, older ones summarized).
4. THE MLEE SHALL save after the run ends and SHALL retry a failed save at the next run end.
5. THE storage formats SHALL be documented so a server can accept them in the shared-world phase.

### Requirement 17: Species journal and templated lore [P8]

**User Story:** As a player, I want to read how my monsters evolved, so that the changes feel like a story I caused.

#### Acceptance Criteria

1. THE Game SHALL provide a Species_Journal screen listing each Species' current traits, Generation, and the main pressures that changed it.
2. WHEN a normal run ends with a Generation change, THE results screen SHALL show a short summary of what changed and why.
3. THE Lore_Generator SHALL produce text from templates filled only with World_State data.
4. Every fact in generated text SHALL match the World_State, checked by tests.
5. THE templated Lore_Generator SHALL always be available as the fallback for any language-model generator.

### Requirement 18: Language-model lore [P8, after templates]

**User Story:** As an ML practitioner, I want to fine-tune and serve a small language model grounded in the game's history, so that I learn the NLP side of deep learning.

#### Acceptance Criteria

1. THE ML lab SHALL build a lore dataset from templates, authored examples and World_State histories.
2. THE ML lab SHALL fine-tune a small open language model with LoRA, and SHALL evaluate it against the templated baseline for factual accuracy and variety.
3. THE language-model Lore_Generator SHALL retrieve the relevant World_State facts before writing (retrieval-augmented generation) and SHALL return structured output.
4. THE MLEE SHALL validate every generated text against the World_State, and SHALL fall back to the template when a fact doesn't match.
5. THE language model SHALL run as a local service or in a desktop build, and SHALL never be required by the browser game.
6. THE language model SHALL only produce text, and SHALL never change game mechanics.
7. THE Game SHALL request lore asynchronously and SHALL never block gameplay on it.

### Requirement 19: Learned enemy policies [P9]

**User Story:** As an ML practitioner, I want to train enemy policies with deep reinforcement learning, so that I learn RL and can compare it with hand-written AI.

#### Acceptance Criteria

1. THE ML lab SHALL train a PPO policy for the elite Tactic environment, against a mix of Bots.
2. THE reward SHALL combine tactical effectiveness, variety and appropriate pressure, and SHALL penalize unavoidable damage and invalid actions. The reward terms SHALL be documented and tested.
3. THE ML lab SHALL evaluate the learned policy against the utility-based selector on fixed seeds and several Bots, and SHALL report results across several training seeds.
4. THE ML lab SHALL train and evaluate a multi-agent policy (MAPPO-style) for small enemy packs, as a research experiment.
5. THE learned policies SHALL be exported as small networks that TypeScript evaluates synchronously, with output parity tests against Python.
6. THE learned policies SHALL choose only masked, valid Tactics, and SHALL keep every telegraph and cooldown.
7. IF a learned policy is unavailable or exceeds its time budget, THEN THE Game SHALL use the utility-based selector.

### Requirement 20: RL player agent [P9]

**User Story:** As the developer, I want a trained player agent, so that I can test balance automatically and give the evolution and director systems a stronger opponent.

#### Acceptance Criteria

1. THE ML lab SHALL train a player agent with PPO in the player environment, including movement, dash and upgrade choices.
2. THE ML lab SHALL report the agent's survival rate and build diversity, compared with the scripted Bots.
3. THE ML lab SHALL use the player agent in balance reports (win rate by build, mutation and World_State generation).
4. THE player agent SHALL NOT ship in the browser game.

### Requirement 21: Shared world [P10, later]

**User Story:** As a player, I want a world shaped by everyone's nights, so that the ecosystem feels like a living place.

#### Acceptance Criteria

1. THE shared-world service SHALL accept Run_Summaries from clients and validate them against the schema and plausibility checks before use.
2. THE shared-world service SHALL compute Generations on a schedule in Python, from aggregated pressures.
3. THE shared-world service SHALL version every Generation and SHALL support rollback to a previous one.
4. THE Game SHALL fall back to the per-player world when the service is unavailable.
5. This phase SHALL start only after the per-player world is complete and reviewed.

### Requirement 22: Evaluation and comparison [All]

**User Story:** As an ML practitioner, I want to show that each ML system improves the game over a simpler baseline, so that the portfolio has evidence rather than claims.

#### Acceptance Criteria

1. THE ML lab SHALL compare three configurations on fixed seeds and Bots: baseline game, rule-based MLEE and trained MLEE.
2. THE evaluation SHALL report survival rate, death-time distribution, build diversity, encounter diversity, Species diversity, Tactic distribution and Threat_Score calibration.
3. THE ML lab SHALL produce an evaluation report and plots for each phase, stored with the dataset and model versions used.
4. WHEN human playtest data is available, THE evaluation SHALL also report the Bot_Human_Gap and human results.
5. A model that scores better offline but makes the game less varied or less fair in evaluation SHALL NOT be enabled.

### Requirement 23: Performance and platform [All]

**User Story:** As a player, I want the game to stay smooth, so that the AI never costs frame rate.

#### Acceptance Criteria

1. THE MLEE SHALL keep its average cost per Sim step within a budget defined in the design, measured by a benchmark.
2. THE browser build SHALL stay within the existing 15 MB limit.
3. THE browser game SHALL keep the existing performance targets with MLEE in `adaptive` mode.
4. THE simulation, MLEE runtime and Model_Registry SHALL stay independent of Phaser and the DOM, so that a desktop build can reuse them.
5. Heavier runtimes (for example ONNX Runtime Web) SHALL be added only when a model needs them and the size and speed cost is measured.

### Requirement 24: Documentation and portfolio [All]

**User Story:** As the developer, I want clear documentation of the system and results, so that a new agent can continue the work and reviewers can understand it.

#### Acceptance Criteria

1. THE repository SHALL contain architecture documentation for MLEE (layers, data flow, contracts) and a training guide for the ML lab.
2. `PROJECT_CONTEXT_MLEE.md` SHALL be updated at the end of each phase with what shipped, how to run it, test URLs and next steps.
3. Each phase SHALL end with a checkpoint: TypeScript tests, Python tests, build and size check all pass.
4. THE repository SHALL contain a portfolio write-up summarizing each model, its evaluation and what was learned.
