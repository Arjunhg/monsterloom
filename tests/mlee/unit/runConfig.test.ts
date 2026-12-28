// Feature: living-ecosystem-engine, task 1.2: contracts and run configuration (Req 1.1–1.3, 1.5)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  AI_MODES,
  COMPETITIVE_RUN_MODES,
  DISABLED_RUN_CONFIG,
  GAMEPLAY_FLAGS,
  affectsGameplay,
  type GameRunMode,
} from '../../../src/ai/contracts';
import { MleeRuntime } from '../../../src/ai/MleeRuntime';
import { deriveRunConfig } from '../../../src/ai/runConfig';
import { MLEE } from '../../../src/data/mlee';
import { prepareMleeRun } from '../../../src/game/Session';
import { Sim, SIM_STEP } from '../../../src/sim/Sim';

const ALL_RUN_MODES: GameRunMode[] = ['normal', 'daily-ranked', 'daily-practice', 'challenge', 'duel'];

describe('deriveRunConfig', () => {
  it('normal runs follow the default mode until a dev override is given', () => {
    const cfg = deriveRunConfig('normal');
    expect(cfg.mode).toBe(MLEE.defaultNormalMode);
    expect(cfg.competitive).toBe(false);
    // P0 ships with AI off: the shipped game must stay the baseline game.
    expect(MLEE.defaultNormalMode).toBe('disabled');
    expect(affectsGameplay(cfg)).toBe(false);
  });

  it('normal adaptive turns every gameplay layer on, with the threat model in shadow', () => {
    const cfg = deriveRunConfig('normal', { ai: 'adaptive' });
    expect(cfg.mode).toBe('adaptive');
    for (const k of GAMEPLAY_FLAGS) expect(cfg[k]).toBe(true);
    expect(cfg.telemetry).toBe(true);
    expect(cfg.threatModel).toBe('shadow');
  });

  it('observe records and shadows but changes no gameplay', () => {
    const cfg = deriveRunConfig('normal', { ai: 'observe' });
    expect(cfg.mode).toBe('observe');
    expect(cfg.telemetry).toBe(true);
    expect(cfg.threatModel).toBe('shadow');
    expect(affectsGameplay(cfg)).toBe(false);
  });

  it('disabled matches the baseline config', () => {
    expect(deriveRunConfig('normal', { ai: 'disabled' })).toEqual(DISABLED_RUN_CONFIG);
  });

  it('competitive runs are never adaptive and keep the world frozen, whatever the override', () => {
    expect(COMPETITIVE_RUN_MODES).toEqual(['daily-ranked', 'daily-practice', 'challenge', 'duel']);
    for (const runMode of COMPETITIVE_RUN_MODES) {
      for (const ai of [undefined, ...AI_MODES]) {
        const cfg = deriveRunConfig(runMode, { ai });
        expect(cfg.competitive).toBe(true);
        expect(cfg.mode).not.toBe('adaptive');
        expect(affectsGameplay(cfg)).toBe(false);
        expect(cfg.evolutionApply).toBe(false);
        expect(cfg.evolutionUpdate).toBe(false);
      }
      expect(deriveRunConfig(runMode).mode).toBe('disabled');
      expect(deriveRunConfig(runMode, { ai: 'adaptive' }).mode).toBe('observe');
    }
  });

  it('passes the model set through and returns frozen configs', () => {
    for (const runMode of ALL_RUN_MODES) {
      const cfg = deriveRunConfig(runMode, { ai: 'observe', modelSet: 'mlee-test' });
      expect(cfg.modelSet).toBe('mlee-test');
      expect(Object.isFrozen(cfg)).toBe(true);
    }
    expect(Object.isFrozen(DISABLED_RUN_CONFIG)).toBe(true);
  });
});

describe('RunState.ai and Sim run config', () => {
  it('a new Sim starts with the baseline config and neutral spawn weights', () => {
    const sim = new Sim({ seed: 5 });
    const ai = sim.state.ai;
    expect(ai.config).toBe(DISABLED_RUN_CONFIG);
    expect(ai.spawnWeights.length).toBe(sim.state.config.enemies.length);
    expect([...ai.spawnWeights].every((w) => w === 1)).toBe(true);
    expect(ai.intent.id).toBe(-1);
    expect(ai.intent.historyLen).toBe(0);
    expect(Number.isNaN(ai.threat.shadow)).toBe(true);
  });

  it('setRunConfig takes effect at the next restart only', () => {
    const sim = new Sim({ seed: 5 });
    const observe = deriveRunConfig('normal', { ai: 'observe' });
    sim.setRunConfig(observe);
    expect(sim.state.ai.config).toBe(DISABLED_RUN_CONFIG);
    sim.restart(6);
    expect(sim.state.ai.config).toBe(observe);
  });

  it('restart resets run-scoped AI state in place without reallocating', () => {
    const sim = new Sim({ seed: 5 });
    const ai = sim.state.ai;
    const weights = ai.spawnWeights;
    const history = ai.intent.history;
    // Dirty every field as later systems will.
    weights.fill(2);
    ai.intent.id = 3;
    ai.intent.until = 99;
    history.fill(4);
    ai.intent.historyLen = 5;
    ai.threat.score = 0.7;
    ai.threat.shadow = 0.6;
    ai.threat.lastEval = 12;
    for (let i = 0; i < 120; i++) sim.stepOnce(SIM_STEP);

    sim.restart(7);
    expect(sim.state.ai).toBe(ai);
    expect(ai.spawnWeights).toBe(weights);
    expect(ai.intent.history).toBe(history);
    expect([...weights].every((w) => w === 1)).toBe(true);
    expect([...history].every((h) => h === -1)).toBe(true);
    expect(ai.intent).toMatchObject({ id: -1, until: 0, historyLen: 0 });
    expect(ai.threat.score).toBe(0);
    expect(Number.isNaN(ai.threat.shadow)).toBe(true);
    expect(ai.threat.lastEval).toBe(Number.NEGATIVE_INFINITY);
  });
});

describe('prepareMleeRun', () => {
  it('derives the config from the run mode and hands it to the runtime and the Sim', () => {
    const sim = new Sim({ seed: 1 });
    const mlee = new MleeRuntime();
    const s = { runMode: 'duel' as GameRunMode, mlee, sim, flags: {} };

    const cfg = prepareMleeRun(s);
    expect(cfg.competitive).toBe(true);
    expect(mlee.runConfig).toBe(cfg);
    expect(mlee.preparedRuns).toBe(1);
    sim.restart(2);
    expect(sim.state.ai.config).toBe(cfg);

    s.runMode = 'normal';
    const next = prepareMleeRun(s);
    expect(next.competitive).toBe(false);
    expect(mlee.preparedRuns).toBe(2);
  });

  it('runs before every sim.restart() in the scenes', () => {
    // Static guard: a new run start that forgets the call would keep a stale
    // config (for example a duel's config carried into a normal run).
    for (const file of ['src/scenes/TitleScene.ts', 'src/scenes/ResultsScene.ts', 'src/scenes/GameScene.ts']) {
      const lines = readFileSync(file, 'utf8').split('\n');
      const isComment = (l: string) => /^\s*(\*|\/\/|\/\*)/.test(l);
      const restarts = lines.flatMap((l, i) => (l.includes('sim.restart(') && !isComment(l) ? [i] : []));
      expect(restarts.length, `${file} has run starts`).toBeGreaterThan(0);
      for (const i of restarts) {
        const before = lines.slice(Math.max(0, i - 4), i).join('\n');
        expect(before, `${file}:${i + 1} must call prepareMleeRun before sim.restart`).toContain('prepareMleeRun(session)');
      }
    }
  });
});
