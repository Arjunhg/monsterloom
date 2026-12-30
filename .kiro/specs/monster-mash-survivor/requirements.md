# Requirements Document

## Introduction

Monster Mash Survivor is a 2D top-down survivor game for the RUN October Jam (theme "Monster Mash", hard deadline Nov 2, 2026 noon PT). It is built with Phaser 3 on the official RUN 2D Phaser template, deployed to RUN.world with the `rundot` CLI, and runs in a sandboxed iframe on web and in iOS/Android webviews.

The player is a monster that builds itself from the body parts of defeated monsters. The character auto-attacks while hordes approach from every direction. Kills drop energy orbs. Filling the energy bar pauses the game and offers 1 of 3 body-part upgrades. Upgrades change how the player fights, not just how hard. One run is one night of about 9 minutes. The sky lightens over time, a boss arrives near the end, and surviving until dawn wins the run.

### Release scope

Every requirement is tagged with the release that delivers it:

- **[v1 – MVP]**: Playable core loop, published publicly as early as possible (target: days 1–5). Includes a minimal version of the two signature hooks: one Mutation_Recipe, and same-type merging up to Merge_Tier 1.
- **[v2]**: Full mutations (4+ recipes), deeper merging (up to Merge_Tier 3), behaviour variety, swarm events, boss, rerolls/bans, polish.

Requirements tagged **[v1 core / v2 full]** have some criteria that ship in v1 and others that extend them in v2. Each criterion is tagged.

### Agreed decisions

- Orientation: **portrait only**.
- Starting monster: **one fixed starter** (a small blob with a basic spit projectile) in v1. More starters can be unlocked in v3 through Meta_Progression.
- Run length: 540 s by default (configurable 480–600 s), boss 90 s before Dawn, a new Behaviour at least every 120 s.
- Performance targets stay as written (50 fps with 300 Enemies, 400 Enemy cap, ≤15 MB, title screen in ≤5 s). Detailed visual effects take priority over pushing these targets higher.
- **[v3]**: Meta progression, daily seeded challenge and leaderboard, social sharing, cosmetic monetization.

Requirements that depend on the RUN SDK (storage, leaderboards, sharing, payments) are stated at a behavioural level. They will be refined after `rundot download-docs` makes the SDK documentation available.

## Glossary

- **Game**: The complete Monster Mash Survivor application running in the RUN host iframe or webview.
- **Run**: One play session, from the start of a night until victory (dawn) or defeat (player death).
- **Night_Clock**: The component that tracks elapsed Run time and the Run's total duration (default 540 seconds).
- **Dawn**: The moment the Night_Clock reaches the Run's total duration.
- **Player**: The player-controlled monster character.
- **Player_Health**: The Player's current hit points. The Player dies when Player_Health reaches 0.
- **Body_Part**: An upgrade taken from a monster type (e.g. fangs, claws, tentacle, extra eye, bat wings, ribcage). Each Body_Part grants or modifies an ability and has a visible sprite attached to the Player.
- **Part_Level**: The current level of a Body_Part the Player owns, from 1 up to that Body_Part's maximum level.
- **Ability**: A combat behaviour granted by a Body_Part (e.g. projectile, piercing, grab, dash, orbital, area-of-effect).
- **Mutation**: A tier-3 Ability unlocked by owning a defined combination of Body_Parts (e.g. 3 extra eyes + tentacle → "Beholder Gaze" beam).
- **Mutation_Recipe**: The definition of which Body_Parts and Part_Levels are required for a Mutation.
- **Enemy**: Any hostile monster entity in a Run.
- **Enemy_Type**: The definition of an Enemy's stats, sprite and Behaviour.
- **Behaviour**: The movement and attack logic of an Enemy_Type (e.g. chaser, charging bat, phasing ghost, splitting slime, ranged witch, elite).
- **Elite**: A stronger Enemy variant that always drops an Upgrade_Token when killed.
- **Boss**: A single unique Enemy that spawns near the end of the Run.
- **Merged_Enemy**: An Enemy created when two eligible Enemies fuse on contact.
- **Merge_Tier**: How many merges produced a Merged_Enemy (a non-merged Enemy has Merge_Tier 0).
- **Spawn_Director**: The component that decides when, where, how many and which Enemies spawn.
- **Threat_Budget**: The number the Spawn_Director uses to cap the total strength of Enemies spawned per time window. It is a function of elapsed Run time.
- **Swarm_Event**: A scripted spawn pattern (e.g. Closing_Ring, Stampede).
- **Closing_Ring**: A Swarm_Event in which Enemies spawn in a circle around the Player and move inward.
- **Stampede**: A Swarm_Event in which a dense group of Enemies crosses the play area in one direction.
- **Energy_Orb**: A collectible dropped on the ground by a killed Enemy. Each Energy_Orb carries an energy value.
- **Pickup_Radius**: The distance from the Player within which Energy_Orbs are attracted to the Player.
- **Energy_Bar**: The HUD meter showing collected energy against the Energy_Threshold.
- **Energy_Threshold**: The amount of energy needed to fill the Energy_Bar for the current level-up.
- **Level_Up_Count**: How many times the Energy_Bar has been filled in the current Run.
- **Upgrade_Menu**: The paused overlay that offers upgrade choices.
- **Upgrade_Offer**: One selectable option in the Upgrade_Menu (a new Body_Part, a Part_Level increase, or a Mutation).
- **Rarity**: The tier of an Upgrade_Offer: Common, Rare or Epic.
- **Upgrade_Token**: A pickup dropped by an Elite. Collecting one opens the Upgrade_Menu.
- **Reroll**: An action that replaces all current Upgrade_Offers with newly drawn ones.
- **Ban**: An action that removes one Upgrade_Offer's Body_Part from the offer pool for the rest of the Run.
- **Input_Manager**: The component that reads keyboard and touch input and produces a movement vector.
- **Input_Mode**: The active input scheme: Keyboard or Touch.
- **Virtual_Joystick**: The on-screen, one-thumb movement control used in Touch Input_Mode.
- **Auto_Aim**: The targeting logic that picks attack targets without player input.
- **Spatial_Hash**: The grid structure used for proximity queries (collision, targeting, merging).
- **Object_Pool**: Pre-allocated, reusable instances of frequently created entities (Enemies, projectiles, Energy_Orbs, particles).
- **Seeded_RNG**: A deterministic pseudo-random number generator created from a numeric seed.
- **HUD**: The heads-up display shown during gameplay.
- **Juice_System**: The component that produces screen shake, hit flashes, particles and sound cues.
- **Reference_Device**: A mid-range mobile phone running the RUN app webview (baseline: a 2021-era Android device with 4 GB RAM, or an iPhone 11). The exact model is to be confirmed during testing.
- **Meta_Progression**: Persistent progress carried between Runs (e.g. a currency and permanent unlocks).
- **Daily_Challenge**: A Run whose Seeded_RNG seed is derived from the current UTC date, so every player gets the same Run that day.
- **Leaderboard**: A ranked list of player scores provided through the RUN SDK.
- **Monster_Card**: A shareable image summarizing the Player's built monster and Run results.
- **Cosmetic_Item**: A purchasable or unlockable visual-only change (skin, trail, color palette) with no effect on gameplay.
- **RUN_SDK**: The RUN.world platform SDK available to games running in the RUN host.

## Requirements

---

## Part A: v1 – MVP

### Requirement 1: Platform, Build and Lifecycle [v1 – MVP]

**User Story:** As a jam entrant, I want the Game to build and run correctly on RUN.world, so that players on web and mobile can play the Game and vote for it.

#### Acceptance Criteria

1. THE Game SHALL be built from the official RUN 2D Phaser template using Phaser 3.
2. WHEN the production build runs, THE Game SHALL output all build artifacts to the `./dist` directory, with every asset referenced by a relative path.
3. THE Game SHALL run inside the RUN host sandboxed iframe on desktop web browsers and inside the RUN iOS and Android webviews.
4. THE Game SHALL use a portrait game layout (logical resolution taller than it is wide) on all devices.
5. WHEN the Game viewport is resized or the device orientation changes, THE Game SHALL rescale the portrait game canvas to fit the viewport, letterboxing any unused area, without distorting the aspect ratio.
6. WHILE the viewport is wider than it is tall on a touch device, THE Game SHALL keep the portrait layout and show a non-blocking hint suggesting the player rotate to portrait.
7. WHEN the host page becomes hidden or loses focus during a Run, THE Game SHALL pause the Run and mute audio.
8. WHEN the host page becomes visible again after an automatic pause, THE Game SHALL keep the Run paused until the player resumes it.
9. WHEN the Game finishes loading, THE Game SHALL show a title screen with a control to start a Run.

### Requirement 2: Input Handling and Auto-Detection [v1 – MVP]

**User Story:** As a player, I want to steer my monster with whatever input my device has, so that I can play comfortably on desktop or mobile.

#### Acceptance Criteria

1. WHILE the Input_Mode is Keyboard, THE Input_Manager SHALL produce a movement vector from the arrow keys and the W, A, S and D keys.
2. WHEN opposing keyboard directions are held at the same time (e.g. left and right), THE Input_Manager SHALL treat that axis as zero.
3. THE Input_Manager SHALL normalize every movement vector to a length between 0 and 1 inclusive, so diagonal movement is no faster than straight movement.
4. WHILE the Input_Mode is Touch, THE Input_Manager SHALL show the Virtual_Joystick at the point where the player's first touch begins, and SHALL produce a movement vector from the thumb's offset relative to that point.
5. WHEN the thumb offset exceeds the Virtual_Joystick's maximum radius, THE Input_Manager SHALL clamp the movement vector length to 1.
6. WHEN the touch controlling the Virtual_Joystick ends, THE Input_Manager SHALL hide the Virtual_Joystick and produce a zero movement vector.
7. WHEN a touch event is received while the Input_Mode is Keyboard, THE Input_Manager SHALL switch the Input_Mode to Touch.
8. WHEN a movement key press is received while the Input_Mode is Touch, THE Input_Manager SHALL switch the Input_Mode to Keyboard and hide the Virtual_Joystick.
9. WHEN the Game starts, THE Input_Manager SHALL set the initial Input_Mode to Touch if the device reports touch support and to Keyboard otherwise.

### Requirement 3: Player Movement, Health and Death [v1 – MVP]

**User Story:** As a player, I want my monster to move and take damage predictably, so that dodging feels fair.

#### Acceptance Criteria

1. WHILE a Run is active and not paused, THE Player SHALL move each frame by the movement vector multiplied by the Player's move speed and the elapsed frame time.
2. WHEN an Enemy hitbox overlaps the Player hitbox and the Player is not invulnerable, THE Player SHALL lose Player_Health equal to that Enemy's contact damage.
3. WHEN the Player takes damage, THE Player SHALL become invulnerable for 0.5 seconds.
4. THE Player SHALL keep Player_Health between 0 and the Player's maximum health inclusive.
5. WHEN Player_Health reaches 0, THE Game SHALL end the Run as a defeat and show the Run results screen.

### Requirement 4: Auto-Attack and Auto-Aim [v1 – MVP]

**User Story:** As a player, I want my monster to attack automatically, so that I can focus on movement and positioning.

#### Acceptance Criteria

1. WHILE a Run is active and not paused, THE Player SHALL fire each owned attack Ability automatically whenever that Ability's cooldown ends.
2. WHEN an attack Ability fires and at least one Enemy is within that Ability's range, THE Auto_Aim SHALL target the Enemy nearest to the Player.
3. IF an attack Ability fires and no Enemy is within that Ability's range, THEN THE Auto_Aim SHALL aim that Ability in the Player's last non-zero movement direction.
4. THE Player SHALL start every Run with exactly one starter attack Ability.
   - [v1 – MVP] The Player SHALL always start as the same fixed starter monster (a small blob) whose starter Ability is a basic spit projectile.
5. WHEN an attack hits an Enemy, THE Enemy SHALL lose health equal to the attack's damage.
6. WHEN an Enemy's health reaches 0, THE Game SHALL remove that Enemy from play and increment the Run kill count by 1.

### Requirement 5: Enemy Spawning and Escalation [v1 – MVP]

**User Story:** As a player, I want monsters to keep coming from every direction in growing numbers, so that the pressure keeps building through the night.

#### Acceptance Criteria

1. WHILE a Run is active and not paused, THE Spawn_Director SHALL spawn Enemies at positions outside the visible camera area and within a fixed margin of the camera edge.
2. THE Spawn_Director SHALL choose spawn positions from all directions around the Player, so that each of the four quadrants around the Player receives at least 15% of spawns in every 60-second window.
3. THE Spawn_Director SHALL compute the Threat_Budget as a non-decreasing function of elapsed Run time.
4. THE Spawn_Director SHALL keep the total threat value of Enemies spawned in each time window at or below that window's Threat_Budget.
5. WHEN elapsed Run time passes a configured stage boundary, THE Spawn_Director SHALL add that stage's Enemy_Types to the spawn pool.
6. THE Spawn_Director SHALL keep the number of active Enemies at or below a configured maximum (default 400).
7. WHEN an active Enemy is farther from the Player than a configured despawn distance, THE Spawn_Director SHALL return that Enemy to its Object_Pool without awarding a kill or dropping an Energy_Orb.

### Requirement 6: Basic Enemy Behaviour [v1 – MVP]

**User Story:** As a player, I want enemies to chase me and crowd around me, so that positioning matters.

#### Acceptance Criteria

1. WHILE a Run is active and not paused, THE Enemy with the chaser Behaviour SHALL move toward the Player's current position at that Enemy_Type's move speed.
2. WHILE two Enemies overlap, THE Game SHALL apply a separation force that pushes them apart, so that Enemies do not stack on a single point.
3. THE v1 – MVP release SHALL include at least 3 Enemy_Types that differ in health, speed, contact damage and sprite.

### Requirement 7: Energy Orbs and Collection [v1 – MVP]

**User Story:** As a player, I want to collect the energy that defeated monsters drop, so that I have to risk moving into danger to power up.

#### Acceptance Criteria

1. WHEN an Enemy is killed, THE Game SHALL spawn an Energy_Orb at that Enemy's position with an energy value set by that Enemy's Enemy_Type.
2. WHILE an Energy_Orb is inside the Pickup_Radius, THE Energy_Orb SHALL move toward the Player.
3. WHEN an Energy_Orb touches the Player, THE Game SHALL add that Energy_Orb's energy value to the Energy_Bar and return the Energy_Orb to its Object_Pool.
4. WHILE an Energy_Orb is outside the Pickup_Radius, THE Energy_Orb SHALL stay at its drop position.
5. IF the number of uncollected Energy_Orbs exceeds a configured maximum (default 300), THEN THE Game SHALL merge the oldest Energy_Orb into the nearest other Energy_Orb, adding its energy value, so that the total uncollected energy is preserved.

### Requirement 8: Energy Bar and Level-Up Threshold [v1 – MVP]

**User Story:** As a player, I want each upgrade to take a bit more energy than the last, so that progression stays steady and does not snowball.

#### Acceptance Criteria

1. WHEN collected energy reaches or exceeds the Energy_Threshold, THE Game SHALL increment the Level_Up_Count by 1, pause the Run and open the Upgrade_Menu.
2. WHEN the Upgrade_Menu closes after a level-up, THE Game SHALL reset the Energy_Bar to zero and carry over any energy above the previous Energy_Threshold.
3. THE Game SHALL compute the Energy_Threshold for each level-up as strictly greater than the Energy_Threshold of the previous level-up.
4. IF carried-over energy reaches or exceeds the new Energy_Threshold, THEN THE Game SHALL open the Upgrade_Menu again before resuming the Run.
5. THE HUD SHALL show the Energy_Bar fill as collected energy divided by Energy_Threshold, clamped between 0 and 1.

### Requirement 9: Upgrade Menu and Selection [v1 – MVP]

**User Story:** As a player, I want to choose 1 of 3 body-part upgrades, so that I can shape how my monster fights.

#### Acceptance Criteria

1. WHEN the Upgrade_Menu opens, THE Upgrade_Menu SHALL show 3 distinct Upgrade_Offers drawn from the eligible offer pool.
2. IF the eligible offer pool contains fewer than 3 Upgrade_Offers, THEN THE Upgrade_Menu SHALL show every remaining eligible Upgrade_Offer, and SHALL fill each empty slot with a fallback offer that restores Player_Health.
3. THE Upgrade_Menu SHALL exclude from the eligible offer pool every Body_Part that is already at its maximum Part_Level.
4. WHEN the player selects an Upgrade_Offer, THE Game SHALL apply that Upgrade_Offer, close the Upgrade_Menu and resume the Run.
5. THE Upgrade_Menu SHALL show each Upgrade_Offer's name, icon, Rarity, current and next Part_Level, and a one-line effect description.
6. THE Upgrade_Menu SHALL accept selection by tap or click in both Input_Modes, and by number keys 1 to 3 in Keyboard Input_Mode.
7. WHILE the Upgrade_Menu is open, THE Game SHALL freeze all gameplay simulation, including the Night_Clock.

### Requirement 10: Rarity Tiers [v1 – MVP]

**User Story:** As a player, I want some upgrades to be rarer and stronger, so that each level-up has some excitement.

#### Acceptance Criteria

1. THE Upgrade_Menu SHALL assign each Upgrade_Offer exactly one Rarity: Common, Rare or Epic.
2. THE Upgrade_Menu SHALL draw Rarity using configured weights, where the Common weight is greater than the Rare weight and the Rare weight is greater than the Epic weight.
3. THE Upgrade_Menu SHALL show each Rarity with its own frame color and label.

### Requirement 11: Body-Part Upgrades [v1 – MVP]

**User Story:** As a player, I want each upgrade to be a monster body part that changes how I fight and shows on my character, so that my monster visibly grows into something unique.

#### Acceptance Criteria

1. THE v1 – MVP release SHALL include at least 6 Body_Parts, each granting a distinct Ability from this set: projectile, piercing, grab, dash, orbital, area-of-effect. The set SHALL include the extra eye and tentacle Body_Parts needed by the v1 "Beholder Gaze" Mutation_Recipe (Requirement 20).
2. WHEN the Player gains a Body_Part, THE Game SHALL attach that Body_Part's sprite to the Player at its defined anchor point within the same frame.
3. WHEN a Body_Part's Part_Level increases, THE Game SHALL change that Body_Part's Ability behaviour in at least one non-damage way (e.g. projectile count, pierce count, radius, cooldown, duration, or an added effect).
4. THE Game SHALL cap each Body_Part at a defined maximum Part_Level (default 5).
5. THE Game SHALL cap the number of distinct Body_Parts the Player can own in one Run (default 6).
6. WHEN the Player owns the maximum number of distinct Body_Parts, THE Upgrade_Menu SHALL offer only level increases for owned Body_Parts and fallback offers.

### Requirement 12: Balance Guardrails [v1 – MVP]

**User Story:** As a player, I want the challenge to keep up with my power, so that the game stays tense and I never become unstoppable.

#### Acceptance Criteria

1. THE Game SHALL cap every stat multiplier from upgrades (damage, attack speed, move speed, Pickup_Radius) at a configured maximum value.
2. THE Spawn_Director SHALL scale Enemy health and Enemy count with elapsed Run time according to configured curves.
3. THE Game SHALL load all balance values (Threat_Budget curve, Energy_Threshold curve, stat caps, Enemy stats, Body_Part stats) from a single data configuration separate from game logic.
4. WHERE debug mode is enabled, THE Game SHALL show an overlay with the current Threat_Budget, active Enemy count, Player DPS estimate and frame rate.

### Requirement 13: Night Clock and Victory at Dawn [v1 – MVP]

**User Story:** As a player, I want to survive one night and see dawn approach, so that each Run has a clear goal and ending.

#### Acceptance Criteria

1. WHILE a Run is active and not paused, THE Night_Clock SHALL advance elapsed Run time by real elapsed time.
2. THE Game SHALL set the default Run duration to 540 seconds, configurable between 480 and 600 seconds.
3. WHILE a Run is active, THE Game SHALL set the scene's sky brightness as a non-decreasing function of elapsed Run time, going from full night at 0 seconds to dawn at the Run duration.
4. WHEN the Night_Clock reaches Dawn and the Player is alive, THE Game SHALL end the Run as a victory and show the Run results screen.
5. THE HUD SHALL show the time remaining until Dawn.

### Requirement 14: HUD [v1 – MVP]

**User Story:** As a player, I want key information on screen at a glance, so that I can make decisions without stopping.

#### Acceptance Criteria

1. WHILE a Run is active, THE HUD SHALL show Player_Health, the Energy_Bar, Level_Up_Count, the time remaining until Dawn and the kill count.
2. WHILE a Run is active, THE HUD SHALL show icons of owned Body_Parts with their Part_Levels.
3. THE HUD SHALL place all elements outside the device safe-area insets and outside the Virtual_Joystick activation zone.
4. WHILE a Run is active, THE HUD SHALL show a pause control that pauses the Run when activated.

### Requirement 15: Run Results and Restart [v1 – MVP]

**User Story:** As a player, I want to see how my run went and jump straight back in, so that I keep playing "one more night".

#### Acceptance Criteria

1. WHEN a Run ends, THE Game SHALL show a results screen with outcome (victory or defeat), survival time, kill count, Level_Up_Count and the Player's final monster with all attached Body_Parts.
2. WHEN the player activates the restart control on the results screen, THE Game SHALL start a new Run with all Run state reset to initial values.
3. WHEN a new Run starts, THE Game SHALL return every pooled entity from the previous Run to its Object_Pool.

### Requirement 16: Performance [v1 – MVP]

**User Story:** As a mobile player, I want the game to stay smooth with hundreds of monsters on screen, so that the horde fantasy works on my phone.

#### Acceptance Criteria

1. WHILE 300 Enemies are active, THE Game SHALL maintain an average frame rate of at least 50 frames per second over any 10-second window on the Reference_Device.
2. THE Game SHALL get Enemies, projectiles, Energy_Orbs and particles from Object_Pools and return them to Object_Pools, instead of creating and destroying them during a Run.
3. THE Game SHALL use a Spatial_Hash for Enemy-to-Player collision, attack-to-Enemy collision, Enemy separation and Auto_Aim nearest-target queries.
4. FOR ALL sets of Enemy positions and a query point, THE Spatial_Hash nearest-neighbour and radius queries SHALL return the same results as a brute-force search over all Enemies.
5. WHEN the Game finishes loading on the Reference_Device over a 10 Mbps connection, THE Game SHALL show the title screen within 5 seconds.
6. THE Game SHALL keep the total production build size at or below 15 MB.
7. THE Game SHALL meet criterion 1 with every Juice_System effect enabled at default settings (particles, hit flashes, glows, screen shake), so that visual detail is not cut to reach the frame-rate target.
8. WHILE the measured average frame rate stays below 45 frames per second for 5 seconds, THE Game SHALL first reduce the particle count per effect, before reducing any other visual feature.

### Requirement 17: Seeded Randomness [v1 – MVP]

**User Story:** As a developer, I want all gameplay randomness to come from a seeded generator, so that Runs can be reproduced for testing and daily challenges.

#### Acceptance Criteria

1. THE Game SHALL create a Seeded_RNG at the start of each Run and use it for all gameplay random decisions (spawning, drops, Upgrade_Offers, Rarity).
2. FOR ALL seeds, two Seeded_RNG instances created from the same seed SHALL produce identical output sequences.
3. WHEN a Run starts without a provided seed, THE Game SHALL generate a new seed and record it in the Run results.

### Requirement 18: Juice and Audio [v1 – MVP]

**User Story:** As a player, I want hits, kills and level-ups to feel punchy, so that the game is satisfying to play.

#### Acceptance Criteria

1. WHEN an Enemy takes damage, THE Juice_System SHALL flash that Enemy's sprite white for 80 milliseconds.
2. WHEN an Enemy is killed, THE Juice_System SHALL emit a pooled death particle burst at that Enemy's position.
3. WHEN the Player takes damage, THE Juice_System SHALL apply a screen shake and play a hurt sound cue.
4. WHEN the Upgrade_Menu opens, THE Juice_System SHALL play a level-up sound cue.
5. WHEN an Energy_Orb is collected, THE Juice_System SHALL play a pickup sound cue, playing at most one pickup sound cue per 50 milliseconds.
6. THE Game SHALL provide settings to mute music, mute sound effects and turn off screen shake, and SHALL keep those settings for the rest of the session.
7. WHEN the Game is first started, THE Game SHALL start audio playback only after the first user interaction, so that host and browser autoplay policies are respected.

### Requirement 19: Art Direction and Assets [v1 – MVP]

**User Story:** As a player, I want a cute-spooky pixel-art night look, so that the game feels on-theme and readable.

#### Acceptance Criteria

1. THE Game SHALL render sprites in a pixel-art style with nearest-neighbour filtering.
2. THE Game SHALL use only original assets or assets generated with `rundot generate`, with no copyrighted characters or third-party art.
3. THE Game SHALL draw the Player, Enemies, Energy_Orbs and enemy projectiles with outlines or colors that contrast with the night background, so that each entity class stays visually distinct when 300 Enemies are active.

---

## Part B: v2 – Depth and Polish

Requirements 20 (Mutations) and 21 (Enemy Merging) also have v1 – MVP criteria. See the tags on each criterion.

### Requirement 20: Mutations [v1 core / v2 full]

**User Story:** As a player, I want specific body-part combinations to evolve into powerful mutations, so that I can plan builds and get game-changing payoffs.

#### Acceptance Criteria

Criteria 2–5 ship in **v1 – MVP**. Criteria 1b and 6 ship in **v2**.

1a. [v1 – MVP] THE Game SHALL define at least 1 Mutation_Recipe: "Beholder Gaze", which requires extra eye at Part_Level 3 plus tentacle at Part_Level 1.
1b. [v2] THE Game SHALL define at least 4 Mutation_Recipes, each listing required Body_Parts and minimum Part_Levels.
2. WHEN the Player owns every Body_Part in a Mutation_Recipe at or above the required Part_Levels and does not yet own that Mutation, THE Upgrade_Menu SHALL include that Mutation as an Epic Upgrade_Offer in the next Upgrade_Menu.
3. WHEN the player selects a Mutation, THE Game SHALL grant the Mutation's Ability, replace the consumed Body_Parts' sprites with the Mutation's combined sprite, and play a mutation effect.
4. THE Game SHALL let the Player own each Mutation at most once per Run.
5. FOR ALL Player Body_Part states, THE Game SHALL report a Mutation as eligible exactly when every requirement of that Mutation's Mutation_Recipe is met.
6. THE results screen SHALL list every Mutation obtained in the Run.

### Requirement 21: Enemy Merging [v1 core / v2 full]

**User Story:** As a player, I want monsters I leave alive to fuse into bigger ones, so that I have to choose between clearing them now or facing worse later.

#### Acceptance Criteria

All criteria ship in **v1 – MVP** with a maximum Merge_Tier of 1. **v2** raises the configured maximum Merge_Tier to 3.

1. WHEN two Enemies of the same Enemy_Type and same Merge_Tier stay in contact for at least 1 second and both are below the configured maximum Merge_Tier (v1: 1, v2: 3), THE Game SHALL replace the two Enemies with one Merged_Enemy at their midpoint.
2. THE Game SHALL give a Merged_Enemy a Merge_Tier one higher than its source Enemies, a larger sprite scale, and health equal to the sum of the source Enemies' current health times a configured merge multiplier of at least 1.
3. WHEN a Merged_Enemy is killed, THE Game SHALL drop Energy_Orbs with a total energy value at least equal to the sum of its source Enemies' energy values.
4. THE Game SHALL exclude the Boss and Elites from merging.
5. WHEN a merge happens, THE Juice_System SHALL play a merge visual effect and sound cue.
6. THE Game SHALL keep the active Enemy count after a merge equal to the count before the merge minus 1.

### Requirement 22: Enemy Behaviour Variety [v2]

**User Story:** As a player, I want new kinds of monster behaviour to appear as the night goes on, so that I keep adapting my strategy.

#### Acceptance Criteria

1. WHEN the Spawn_Director introduces a new Behaviour for the first time in a Run, THE HUD SHALL show a short banner naming the new monster for 2 seconds.
2. THE Spawn_Director SHALL introduce at least one new Behaviour in every 120-second interval of the Run until all Behaviours are introduced.
3. WHEN a bat group spawns, THE Enemy with the charging bat Behaviour SHALL show a 0.75-second telegraph line and then charge in a straight line along the telegraphed direction.
4. THE Enemy with the phasing ghost Behaviour SHALL ignore the Enemy separation force and SHALL be excluded from merging.
5. WHEN an Enemy with the splitting slime Behaviour above minimum size is killed, THE Game SHALL spawn 2 smaller slime Enemies at its position.
6. WHILE the Player is within its attack range, THE Enemy with the ranged witch Behaviour SHALL keep a set distance from the Player and fire pooled projectiles at the Player's position on a cooldown.
7. WHEN an Elite is killed, THE Game SHALL drop an Upgrade_Token at the Elite's position.
8. WHEN the Player collects an Upgrade_Token, THE Game SHALL open the Upgrade_Menu without changing the Energy_Bar or the Energy_Threshold.
9. THE Game SHALL draw Elites with a distinct glow or outline so that Elites are distinguishable from regular Enemies.

### Requirement 23: Swarm Events [v2]

**User Story:** As a player, I want occasional scripted swarm events, so that the night has memorable spikes of danger.

#### Acceptance Criteria

1. THE Spawn_Director SHALL trigger Swarm_Events at configured times in the Run, with at least 2 Swarm_Events per Run.
2. WHEN a Swarm_Event is about to start, THE HUD SHALL show a warning for 2 seconds before the first Swarm_Event Enemy spawns.
3. WHEN a Closing_Ring starts, THE Spawn_Director SHALL spawn Enemies evenly spaced on a circle centred on the Player, with at least one gap wide enough for the Player hitbox to pass through, and SHALL move those Enemies toward the circle's centre.
4. WHEN a Stampede starts, THE Spawn_Director SHALL spawn a group of Enemies along one off-screen edge, moving in a straight line across the play area to the opposite edge.
5. WHEN Stampede Enemies reach the opposite despawn boundary, THE Spawn_Director SHALL return those Enemies to their Object_Pools.

### Requirement 24: Boss [v2]

**User Story:** As a player, I want a boss to show up before dawn, so that the night ends on a climax.

#### Acceptance Criteria

1. WHEN the Night_Clock reaches a configured boss time (default 90 seconds before Dawn), THE Spawn_Director SHALL spawn exactly one Boss.
2. WHILE the Boss is alive, THE HUD SHALL show a Boss health bar.
3. THE Boss SHALL use at least 2 distinct attack patterns, each preceded by a visual telegraph of at least 0.5 seconds.
4. WHEN the Boss is killed before Dawn, THE Game SHALL drop an Upgrade_Token and a burst of Energy_Orbs at the Boss's position.
5. WHEN the Night_Clock reaches Dawn while the Boss is alive, THE Game SHALL end the Run as a victory and show the Boss fleeing from the sunrise.

### Requirement 25: Rerolls and Bans [v2]

**User Story:** As a player, I want a few rerolls and bans per run, so that I can steer my build toward the mutations I want.

#### Acceptance Criteria

1. WHEN a Run starts, THE Game SHALL give the Player a configured number of Rerolls (default 2) and Bans (default 2).
2. WHEN the player activates Reroll with at least 1 Reroll remaining, THE Upgrade_Menu SHALL replace all current Upgrade_Offers with newly drawn offers and decrement the remaining Rerolls by 1.
3. WHEN the player bans an Upgrade_Offer with at least 1 Ban remaining, THE Upgrade_Menu SHALL remove that Upgrade_Offer's Body_Part from the offer pool for the rest of the Run, replace that slot with a newly drawn offer, and decrement the remaining Bans by 1.
4. IF the player has 0 Rerolls remaining, THEN THE Upgrade_Menu SHALL show the Reroll control as disabled.
5. IF the player has 0 Bans remaining, THEN THE Upgrade_Menu SHALL show the Ban control as disabled.
6. THE Upgrade_Menu SHALL exclude Body_Parts the Player already owns from Ban.
7. FOR ALL sequences of Upgrade_Menu actions in a Run, THE Upgrade_Menu SHALL never offer a banned Body_Part after that Body_Part is banned.

---

## Part C: v3 – Retention, Social and Monetization

### Requirement 26: Meta Progression [v3]

**User Story:** As a returning player, I want to earn permanent unlocks between runs, so that I have a reason to come back.

#### Acceptance Criteria

1. WHEN a Run ends, THE Game SHALL award a Meta_Progression currency amount computed from survival time, kill count and outcome.
2. WHEN Meta_Progression changes, THE Game SHALL save the Meta_Progression state through RUN_SDK storage.
3. WHEN the Game starts, THE Game SHALL load the saved Meta_Progression state through RUN_SDK storage.
4. IF RUN_SDK storage is unavailable or returns an error, THEN THE Game SHALL keep the Meta_Progression state in session memory, allow play to continue, and retry saving at the end of the next Run.
5. THE Game SHALL limit Meta_Progression unlocks to new starting Body_Parts, new Body_Parts added to the offer pool, Cosmetic_Items, and small capped stat bonuses within the Requirement 12 caps.
6. FOR ALL valid Meta_Progression states, serializing and then deserializing the state SHALL produce an equivalent state.
7. IF a loaded Meta_Progression state fails validation, THEN THE Game SHALL fall back to a default state and keep the invalid data unchanged in storage.

### Requirement 27: Daily Seeded Challenge and Leaderboard [v3]

**User Story:** As a competitive player, I want a daily challenge with the same seed for everyone and a leaderboard, so that I can compare my run with other players.

#### Acceptance Criteria

1. THE Game SHALL derive the Daily_Challenge seed deterministically from the current UTC date, so that every player gets the same seed on the same UTC date.
2. WHILE a Daily_Challenge Run is active, THE Game SHALL disable Meta_Progression stat bonuses, so that all players start under equal conditions.
3. WHEN a Daily_Challenge Run ends, THE Game SHALL submit the player's score to the daily Leaderboard through the RUN_SDK.
4. THE Game SHALL compute the Daily_Challenge score from survival time, kill count and a victory bonus using a fixed published formula.
5. WHEN the player opens the Leaderboard screen, THE Game SHALL show the top scores and the player's own rank for the current UTC date.
6. IF the Leaderboard submission fails, THEN THE Game SHALL show a non-blocking error message and offer a retry.
7. THE Game SHALL allow one ranked Daily_Challenge attempt per player per UTC date, with further attempts marked as unranked practice.

### Requirement 28: Monster Card and Friend Challenges [v3]

**User Story:** As a social player, I want to share a card of my monster and challenge friends to beat my run, so that I can show off and bring friends in.

#### Acceptance Criteria

1. WHEN the player activates the share control on the results screen, THE Game SHALL generate a Monster_Card image showing the Player's monster with attached Body_Parts and Mutations, the outcome, survival time and kill count.
2. WHEN the Monster_Card is generated, THE Game SHALL open the RUN_SDK share flow with the Monster_Card and a challenge link.
3. THE Game SHALL encode the Run seed and the sharer's score in the challenge link.
4. WHEN the Game is opened from a challenge link, THE Game SHALL start a Run with the encoded seed and show the sharer's score as the target.
5. FOR ALL valid challenge payloads, encoding and then decoding the challenge link payload SHALL produce an equivalent payload.
6. IF a challenge link payload is malformed, THEN THE Game SHALL ignore the payload and open the title screen normally.

### Requirement 29: Cosmetic Monetization [v3]

**User Story:** As a player, I want to optionally buy cosmetic items, so that I can support the game without getting a gameplay advantage.

#### Acceptance Criteria

1. WHERE RUN_SDK payments are supported, THE Game SHALL offer Cosmetic_Items for purchase through the RUN_SDK payment flow.
2. THE Game SHALL limit every purchasable item to visual-only effects, with no change to any gameplay stat, Ability, offer pool or Seeded_RNG outcome.
3. WHEN a purchase completes successfully, THE Game SHALL grant the Cosmetic_Item and save ownership through RUN_SDK storage.
4. IF a purchase fails or is cancelled, THEN THE Game SHALL leave the player's owned items unchanged and show a non-blocking message.
5. WHERE RUN_SDK payments are not supported, THE Game SHALL hide all purchase controls and keep Cosmetic_Items unlockable through Meta_Progression.

### Requirement 30: Frenzy Meter [v4]

**User Story:** As a player, I want rapid kills to build toward a short power surge, so that aggressive play feels thrilling and is rewarded.

#### Acceptance Criteria

1. WHEN the player kills enemies, THE Game SHALL charge a Frenzy meter; the meter SHALL decay over time while not full and not active.
2. WHEN the meter reaches full, THE Game SHALL activate Frenzy for a fixed window: increased move speed and damage, and kills during the window SHALL count double toward the run score.
3. WHEN the Frenzy window ends, THE Game SHALL restore the player's pre-Frenzy stats exactly and empty the meter.
4. THE Game SHALL show the meter in the HUD at all times during a run and a distinct screen-edge glow while Frenzy is active.
5. Frenzy behaviour SHALL be part of the deterministic simulation (same seed and inputs → same activations) so Daily and Challenge runs stay fair.
6. Frenzy multipliers SHALL compose with Meta_Progression stat bonuses and SHALL NOT permanently alter the capped stats outside the window.

### Requirement 31: Blood Moon Surges [v4]

**User Story:** As a player, I want periodic danger spikes during the night, so that runs have peaks of risk and reward instead of a flat difficulty curve.

#### Acceptance Criteria

1. THE Game SHALL schedule 2–3 Blood Moon surge windows per night, derived deterministically from the Run seed (same seed → same schedule), each 20 seconds long.
2. Surges SHALL NOT start in the first 30 seconds of a run, SHALL NOT overlap each other, and SHALL end before the boss encounter window.
3. WHILE a surge is active, THE Game SHALL increase the enemy spawn rate, tint the sky red, and show a start banner.
4. Kills during a surge SHALL pay bonus score (counting double like Frenzy kills) and bonus Bones at run end, tracked separately as surge kills.
5. WHEN a surge starts or ends, THE Game SHALL emit a simulation event; rendering and HUD SHALL react to events/state only, with no render-side timers.

### Requirement 32: Achievements [v4]

**User Story:** As a player, I want long-term goals that recognise my best runs, so that I have reasons to keep playing beyond a single night.

#### Acceptance Criteria

1. THE Game SHALL define an achievement catalogue evaluated from run-end stats and Meta_Progression state, including: winning a night, 500 kills in one run, 60 seconds without taking damage, owning 3 Mutations at once, beating a friend-challenge target, finishing 5 daily runs, and owning 4 Cosmetic_Items.
2. WHEN an achievement's condition is first met, THE Game SHALL unlock it exactly once, persist it through RUN_SDK storage, and never revoke it.
3. WHEN a run ends, THE Game SHALL show newly unlocked achievements on the results screen; the title screen SHALL show total achievement progress.
4. IF stored achievement data is missing or malformed, THEN THE Game SHALL treat it as no achievements unlocked without discarding other Meta_Progression data.
5. Achievements SHALL be recognition only: unlocking one SHALL NOT change any gameplay stat, Ability, offer pool or Seeded_RNG outcome.

### Requirement 33: Duel Night Multiplayer [v5]

**User Story:** As a player, I want to race one friend through the same seeded night in real time, so that our builds and decisions decide whose monster performs better.

#### Acceptance Criteria

1. THE Game SHALL let one player create a two-player room and another player on a separate device join it with a short room code.
2. WHEN both players are ready, THE Game SHALL start both runs from one server-issued seed and disable permanent stat multipliers for the duel while retaining each player's owned starting parts.
3. WHILE a duel is active, THE Game SHALL relay each player's elapsed time, kills, score, HP, max HP and level to the rival at regular intervals and show both players' live progress in the HUD.
4. WHEN a player finishes, THE Game SHALL report that player's outcome, survival time, kills and score; when both have finished, the room authority SHALL declare the higher score the winner (or a draw on an exact tie).
5. IF a rival disconnects during play, THEN THE Game SHALL show that they left and award the remaining player a forfeit win without ending that player's local run early.
6. Duel SHALL leave the deterministic single-player simulation and all non-duel run modes unchanged; networking failures SHALL surface as a recoverable lobby error rather than starting an unintended run.
7. THE Game SHALL support RUN realtime rooms on the RUN host and an anonymous PartyServer WebSocket transport on standalone hosting, selecting the latter only when `VITE_DUEL_WS_URL` is configured.
