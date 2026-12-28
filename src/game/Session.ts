/**
 * Process-wide game session shared by every scene (task 10).
 *
 * Holds the single Sim, the PlatformService, the InputManager and session
 * settings. Scenes get it with `getSession()`; main.ts creates it with
 * `initSession(platform)` before the Phaser game starts.
 */
import { decodeChallenge, type ChallengePayload } from '../meta/ChallengeLink';
import { DailyChallenge } from '../meta/DailyChallenge';
import { MetaProgression } from '../meta/MetaProgression';
import type { PlatformService } from '../platform/PlatformService';
import { InputManager } from '../sim/input/InputManager';
import { Sim } from '../sim/Sim';
import type { DuelLike } from '../duel/protocol';
import { isAiMode, type AiMode, type GameRunMode, type RunConfig } from '../ai/contracts';
import { MleeRuntime } from '../ai/MleeRuntime';
import { deriveRunConfig } from '../ai/runConfig';

export interface Settings {
  musicMuted: boolean;
  sfxMuted: boolean;
  shakeEnabled: boolean;
}

/**
 * Which kind of run is (or was last) in progress. Daily runs disable meta stat bonuses.
 * Defined in `src/ai/contracts` so the AI layer doesn't import the game layer.
 */
export type RunMode = GameRunMode;

export interface Session {
  readonly platform: PlatformService;
  readonly sim: Sim;
  /** Permanent progression (task 20); state is usable immediately (defaults until load lands). */
  readonly meta: MetaProgression;
  /** Resolves once the boot meta load finished and bonuses were applied to the Sim. */
  readonly metaReady: Promise<void>;
  /** Daily challenge state (ranked-date flag + pending score). */
  readonly daily: DailyChallenge;
  /** Resolves once the boot daily-state load finished. */
  readonly dailyReady: Promise<void>;
  /** Current run kind; set by Title/Results run starts. */
  runMode: RunMode;
  /** UTC date key of the current daily run (claimed at run start), else null. */
  dailyDate: string | null;
  /** Valid challenge payload from launch params, waiting for Title to start it. */
  pendingChallenge: ChallengePayload | null;
  /** Target score of the current challenge run, else null. */
  challengeTarget: number | null;
  /** Resolves once launch params were read and any challenge payload decoded. */
  readonly challengeReady: Promise<void>;
  /** Live Duel Night client while a duel lobby/run is active, else null. */
  duel: DuelLike | null;
  /** MLEE state that outlives a run (config now; models, profile and world in later phases). */
  readonly mlee: MleeRuntime;
  readonly input: InputManager;
  /** Kept for the whole session (Req 18.6). */
  readonly settings: Settings;
  /**
   * Flags from the URL: ?debug=1, ?stress=300, ?seed=123, plus dev-build-only
   * MLEE flags ?ai=disabled|observe|adaptive and ?aiDebug=1 (ignored in production).
   */
  readonly flags: { debug: boolean; stress: number; seed?: number; ai?: AiMode; aiDebug: boolean };
  /** True once the first pointer/key interaction has unlocked audio (Req 18.7). */
  audioUnlocked: boolean;
}

let session: Session | null = null;

function readFlags(): Session['flags'] {
  return parseFlags(typeof window === 'undefined' ? '' : window.location.search, import.meta.env.DEV);
}

/** Parses URL flags. `dev` gates the MLEE flags, so production URLs can't change the AI mode. */
export function parseFlags(search: string, dev: boolean): Session['flags'] {
  const q = new URLSearchParams(search);
  const stress = Number(q.get('stress') ?? 0);
  const seedRaw = q.get('seed');
  const seed = seedRaw !== null && Number.isFinite(Number(seedRaw)) ? Number(seedRaw) : undefined;
  const aiRaw = q.get('ai');
  const ai = dev && isAiMode(aiRaw) ? aiRaw : undefined;
  return {
    debug: q.get('debug') === '1',
    stress: Number.isFinite(stress) ? Math.max(0, stress) : 0,
    seed,
    ai,
    aiDebug: dev && q.get('aiDebug') === '1',
  };
}

/** Pushes the current meta bonuses into the Sim for subsequent run starts. */
export function syncMetaBonuses(s: Session): void {
  s.sim.setBonuses(s.meta.runBonuses());
}

/**
 * Derives this run's MLEE config from `runMode` and hands it to the runtime
 * and the Sim (living-ecosystem-engine Req 1.2). Call it after setting
 * `runMode` and before every `sim.restart()`.
 */
export function prepareMleeRun(s: {
  runMode: RunMode;
  mlee: MleeRuntime;
  sim: Sim;
  flags: { ai?: AiMode };
}): RunConfig {
  const config = s.mlee.prepareRun(deriveRunConfig(s.runMode, { ai: s.flags.ai }));
  s.sim.setRunConfig(config);
  s.sim.setAiHooks(s.mlee.aiHooks);
  return config;
}

export function initSession(platform: PlatformService): Session {
  const flags = readFlags();
  const hasTouch =
    typeof window !== 'undefined' && ('ontouchstart' in window || (navigator.maxTouchPoints ?? 0) > 0);
  const sim = new Sim({ seed: flags.seed, assertFinite: import.meta.env.DEV });
  const meta = new MetaProgression(platform);
  // Load at boot without blocking game creation (Req 26.3): defaults until it
  // lands, then bonuses apply to every run started afterwards.
  const metaReady = meta
    .load()
    .then(() => {
      // Dev-only test grant: ?bones=500 (ignored in production builds).
      if (import.meta.env.DEV && typeof window !== 'undefined') {
        const bones = Number(new URLSearchParams(window.location.search).get('bones') ?? 0);
        if (Number.isFinite(bones) && bones > 0) {
          meta.grantCurrency(bones);
          platform.log(`[Session] dev grant: +${Math.floor(bones)} Bones`);
        }
      }
      sim.setBonuses(meta.runBonuses());
    })
    .catch(() => {
      // MetaProgression.load never rejects; keep the session alive regardless.
    });
  const daily = new DailyChallenge(platform);
  const dailyReady = daily
    .load()
    .then(() => undefined)
    .catch(() => {
      // DailyChallenge.load never rejects; keep the session alive regardless.
    });
  // Friend challenge (task 22): decode the `challenge` launch param. A
  // malformed payload is ignored and the title screen opens normally (28.6).
  const challengeReady = platform
    // Generous wait: on the real host the share intent may need a deferred
    // deep-link resolution round trip after the SDK handshake.
    .getLaunchParams(3000)
    .then((params) => {
      const raw = params.challenge;
      if (!raw || !session) return;
      const payload = decodeChallenge(raw);
      if (payload) session.pendingChallenge = payload;
    })
    .catch(() => {
      // Launch params are best-effort; no challenge is a normal boot.
    });
  session = {
    platform,
    sim,
    meta,
    metaReady,
    daily,
    dailyReady,
    runMode: 'normal',
    dailyDate: null,
    pendingChallenge: null,
    challengeTarget: null,
    challengeReady,
    duel: null,
    mlee: new MleeRuntime(),
    input: new InputManager(hasTouch),
    settings: { musicMuted: false, sfxMuted: false, shakeEnabled: true },
    flags,
    audioUnlocked: false,
  };
  return session;
}

export function getSession(): Session {
  if (!session) throw new Error('Session not initialised: call initSession() in main.ts first');
  return session;
}
