// Feature: living-ecosystem-engine, task 1.3: AI hook systems and dev flags (Req 1.6, 1.7)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { formatAiDebug } from '../../../src/ai/aiDebug';
import { DISABLED_RUN_CONFIG, type RunConfig } from '../../../src/ai/contracts';
import { NULL_AI_HOOKS, type SimAiHooks } from '../../../src/ai/hooks';
import { MleeRuntime } from '../../../src/ai/MleeRuntime';
import { deriveRunConfig } from '../../../src/ai/runConfig';
import { parseFlags, prepareMleeRun } from '../../../src/game/Session';
import { Sim, SIM_STEP } from '../../../src/sim/Sim';
import { aiObserveSystem } from '../../../src/sim/systems/AiObserveSystem';
import { encounterSystem } from '../../../src/sim/systems/EncounterSystem';
import { tacticSystem } from '../../../src/sim/systems/TacticSystem';
import { GOLDEN_ROOT, ACTIVE_GOLDEN_SET, GOLDEN_SPECS, runScripted, toPlain, type GoldenRun } from '../helpers/scripted';

/** Hooks that record which hook ran, in order. */
function recordingHooks(): { hooks: SimAiHooks; calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    hooks: {
      observe: () => calls.push('observe'),
      encounter: () => calls.push('encounter'),
      tactics: () => calls.push('tactics'),
    },
  };
}

function stepped(config: RunConfig, hooks: SimAiHooks, steps: number): Sim {
  const sim = new Sim({ seed: 11, runConfig: config, aiHooks: hooks });
  for (let i = 0; i < steps; i++) sim.stepOnce(SIM_STEP);
  return sim;
}

describe('MLEE hook systems', () => {
  it('call nothing when AI is disabled', () => {
    const { hooks, calls } = recordingHooks();
    const sim = stepped(DISABLED_RUN_CONFIG, hooks, 30);
    expect(calls).toEqual([]);
    expect(sim.state.ai.hookCalls).toEqual({ observe: 0, encounter: 0, tactics: 0 });
  });

  it('observe mode calls only the observe hook, once per step', () => {
    const { hooks, calls } = recordingHooks();
    const sim = stepped(deriveRunConfig('normal', { ai: 'observe' }), hooks, 30);
    expect(calls).toEqual(Array(30).fill('observe'));
    expect(sim.state.ai.hookCalls).toEqual({ observe: 30, encounter: 0, tactics: 0 });
  });

  it('adaptive mode calls all three hooks in step order', () => {
    const { hooks, calls } = recordingHooks();
    stepped(deriveRunConfig('normal', { ai: 'adaptive' }), hooks, 3);
    expect(calls).toEqual(['observe', 'encounter', 'tactics', 'observe', 'encounter', 'tactics', 'observe', 'encounter', 'tactics']);
  });

  it('competitive runs never reach the encounter or tactic hooks', () => {
    for (const runMode of ['daily-ranked', 'daily-practice', 'challenge', 'duel'] as const) {
      const { hooks, calls } = recordingHooks();
      stepped(deriveRunConfig(runMode, { ai: 'adaptive' }), hooks, 10);
      expect(calls.every((c) => c === 'observe')).toBe(true);
    }
  });

  it('stop calling hooks once the run has ended', () => {
    const { hooks, calls } = recordingHooks();
    const sim = new Sim({ seed: 11, runConfig: deriveRunConfig('normal', { ai: 'adaptive' }), aiHooks: hooks });
    sim.state.outcome = 'defeat';
    // Call the systems directly: Sim.stepOnce already skips ended runs, so this checks their own guard.
    for (const system of [aiObserveSystem, encounterSystem, tacticSystem]) system(sim.ctx, SIM_STEP);
    expect(calls).toEqual([]);
    expect(sim.state.ai.hookCalls).toEqual({ observe: 0, encounter: 0, tactics: 0 });
  });

  it('setAiHooks switches hooks at the next restart only', () => {
    const first = recordingHooks();
    const second = recordingHooks();
    const sim = new Sim({ seed: 3, runConfig: deriveRunConfig('normal', { ai: 'observe' }), aiHooks: first.hooks });
    sim.setRunConfig(deriveRunConfig('normal', { ai: 'observe' }));
    sim.setAiHooks(second.hooks);
    sim.stepOnce(SIM_STEP);
    expect(first.calls).toEqual(['observe']);
    expect(second.calls).toEqual([]);
    sim.restart(4);
    sim.stepOnce(SIM_STEP);
    expect(first.calls).toEqual(['observe']);
    expect(second.calls).toEqual(['observe']);
    expect(sim.state.ai.hookCalls.observe).toBe(1);
  });

  it('are placed in the design order inside Sim', () => {
    const src = readFileSync('src/sim/Sim.ts', 'utf8');
    const body = src.slice(src.indexOf('this.systems = ['));
    const order = [
      'createPlayerSystem',
      'aiObserveSystem',
      'bloodMoonSystem',
      'encounterSystem',
      'spawnDirector',
      'bossSpawnSystem',
      'tacticSystem',
      'enemyAISystem',
    ].map((name) => body.indexOf(name));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});

describe('observe and adaptive with no-op hooks leave gameplay unchanged', () => {
  // The short mortal runs plus one 200 s god run: death path and later content.
  const specs = [GOLDEN_SPECS[0], GOLDEN_SPECS[1], GOLDEN_SPECS[4]];
  for (const spec of specs) {
    for (const ai of ['observe', 'adaptive'] as const) {
      it(`seed ${spec.seed} with ai=${ai} matches the golden`, () => {
        const golden = JSON.parse(
          readFileSync(`${GOLDEN_ROOT}/${ACTIVE_GOLDEN_SET}/seed-${spec.seed}.json`, 'utf8'),
        ) as GoldenRun;
        const live = toPlain(
          runScripted(spec, golden.scriptSeed, { runConfig: deriveRunConfig('normal', { ai }), aiHooks: NULL_AI_HOOKS }),
        );
        expect(live).toEqual(golden);
      }, 60_000);
    }
  }
});

describe('MLEE dev flags', () => {
  it('dev builds read ?ai= and ?aiDebug=1', () => {
    expect(parseFlags('?ai=observe&aiDebug=1', true)).toMatchObject({ ai: 'observe', aiDebug: true });
    expect(parseFlags('?ai=adaptive', true)).toMatchObject({ ai: 'adaptive', aiDebug: false });
  });

  it('ignores unknown AI modes', () => {
    expect(parseFlags('?ai=turbo', true).ai).toBeUndefined();
  });

  it('production builds ignore both flags and keep the other flags', () => {
    const f = parseFlags('?ai=adaptive&aiDebug=1&debug=1&seed=9', false);
    expect(f.ai).toBeUndefined();
    expect(f.aiDebug).toBe(false);
    expect(f.debug).toBe(true);
    expect(f.seed).toBe(9);
  });

  it('prepareMleeRun applies the ?ai= override and the runtime hooks', () => {
    const sim = new Sim({ seed: 1 });
    const mlee = new MleeRuntime();
    const cfg = prepareMleeRun({ runMode: 'normal', mlee, sim, flags: { ai: 'observe' } });
    expect(cfg.mode).toBe('observe');
    sim.restart(2);
    sim.stepOnce(SIM_STEP);
    expect(sim.state.ai.config).toBe(cfg);
    expect(sim.state.ai.hookCalls.observe).toBe(1);
    expect(sim.ctx.ai).toBe(mlee.aiHooks);
  });
});

describe('AI debug overlay text', () => {
  it('shows mode, run mode, layer switches, world state, models and hook counts', () => {
    const sim = stepped(deriveRunConfig('duel', { ai: 'adaptive' }), NULL_AI_HOOKS, 4);
    const text = formatAiDebug('duel', sim.state.ai.config, sim.state.ai, 'none loaded (rule fallbacks)');
    expect(text).toContain('MLEE observe (competitive) · duel');
    expect(text).toContain('director off');
    expect(text).toContain('world     frozen');
    expect(text).toContain('models    none loaded (rule fallbacks)');
    expect(text).toContain('hooks     obs 4 · enc 0 · tac 0');
  });
});
