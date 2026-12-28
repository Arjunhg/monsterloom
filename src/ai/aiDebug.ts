/**
 * Text for the MLEE debug overlay (`?aiDebug=1`, dev builds only, Req 1.7).
 * Pure so it can be tested without Phaser; HudScene only displays it.
 */
import type { GameRunMode, RunConfig } from './contracts';
import type { RunAiState } from './runAiState';

const onOff = (v: boolean): string => (v ? 'on ' : 'off');

export function formatAiDebug(runMode: GameRunMode, config: RunConfig, ai: RunAiState, models: string): string {
  const calls = ai.hookCalls;
  return [
    `MLEE ${config.mode}${config.competitive ? ' (competitive)' : ''} · ${runMode}`,
    `telemetry ${onOff(config.telemetry)}  threat   ${config.threatModel}`,
    `profile   ${onOff(config.playerAdaptation)}  director ${onOff(config.encounterDirector)}`,
    `evolve    ${onOff(config.evolutionApply)}  tactics  ${onOff(config.learnedTactics)}`,
    `world     ${config.evolutionUpdate ? 'evolves at run end' : 'frozen'}`,
    `models    ${models}`,
    `hooks     obs ${calls.observe} · enc ${calls.encounter} · tac ${calls.tactics}`,
  ].join('\n');
}
