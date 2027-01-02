import { EventEmitter } from 'node:events';
import { afterEach, expect, it, vi } from 'vitest';
import { initSession } from '../../src/game/Session';
import { FakePlatform } from '../../src/platform/FakePlatform';
import { encodeChallenge } from '../../src/meta/ChallengeLink';
import TitleScene from '../../src/scenes/TitleScene';
import { WinterScene, WINTER_SCENE } from '../../src/winter/WinterScene';

// Only replace the view surface. Title dispatch, session, save logic and simulation are real.
vi.mock('../../src/duel/DuelClient', () => ({ createDuelClient: vi.fn() }));
vi.mock('phaser', () => ({ default: {
  Scene: class {}, Core: { Events: { BLUR: 'blur', HIDDEN: 'hidden' } }, Scenes: { Events: { SHUTDOWN: 'shutdown', PRE_UPDATE: 'preupdate', UPDATE: 'update' } },
  Scale: { Events: { RESIZE: 'resize' } },
} }));
vi.mock('../../src/juice/AudioManager', () => ({ getAudio: () => ({ unlock: vi.fn() }) }));
afterEach(() => vi.unstubAllGlobals());

async function flush() {
  await vi.dynamicImportSettled();
  await new Promise<void>(resolve => setImmediate(resolve));
}

function mount(view: TitleScene | WinterScene, textures = true) {
  const keyboard = new EventEmitter();
  // Phaser allows off(event) without a callback.
  keyboard.off = (name, fn) => fn ? keyboard.removeListener(name, fn) : keyboard.removeAllListeners(name);
  const events = new EventEmitter();
  const start = vi.fn(() => events.emit('shutdown'));
  const labels: string[] = [];
  const item = {
    setOrigin: () => item, setAlpha: () => item, setDisplaySize: () => item,
    setFlipX: () => item, setScale: () => item, setPosition: () => item, setTint: () => item,
    setVisible: () => item, setInteractive: () => item, setFixedSize: () => item,
    setPadding: () => item, setBackgroundColor: () => item, setDepth: () => item,
    setText: (t: string) => { labels.push(t); return item; },
    on: vi.fn(), add: vi.fn(), fillGradientStyle: vi.fn(), fillRect: vi.fn(),
    fillCircle: vi.fn(), fillStyle: () => item, lineStyle: vi.fn(), clear: vi.fn(),
    fillRoundedRect: vi.fn(), strokeRoundedRect: vi.fn(),
  };
  Object.assign(view, {
    input: Object.assign(new EventEmitter(), { keyboard }), events, sound: {},
    game: { events: new EventEmitter(), scene: { keys: {} } }, scene: { start, add: vi.fn(), isActive: () => !start.mock.calls.length },
    scale: Object.assign(new EventEmitter(), { width: 720, height: 1560 }),
    cameras: { main: { setViewport: vi.fn(), setBackgroundColor: vi.fn() } },
    add: { graphics: () => item, image: () => item, tileSprite: () => item, zone: () => item,
      container: () => item, text: (_x: number, _y: number, text: string) => item.setText(text) },
    tweens: { add: vi.fn() }, textures: { exists: () => textures },
  });
  view.create();
  return { keyboard, events, start, labels, gameEvents: view.game.events };
}

function boot(search = '?snow=1') {
  const platform = new FakePlatform();
  vi.stubGlobal('window', { location: { search }, ontouchstart: null, dispatchEvent: vi.fn() });
  return { platform, session: initSession(platform) };
}

it('leaves the normal title untouched when disabled', async () => {
  boot('?snow=0');
  const title = mount(new TitleScene());
  title.keyboard.emit('keydown-W');
  await flush();
  expect(title.labels.join(' ')).not.toContain('Snowmageddon');
  expect(title.start).not.toHaveBeenCalled();
  title.keyboard.emit('keydown-ENTER');
  expect(title.start).toHaveBeenCalledWith('game');
});

it('delayed friend links win over a pending winter tap', async () => {
  const platform = new FakePlatform();
  let resolve!: (params: Record<string, string>) => void;
  vi.spyOn(platform, 'getLaunchParams').mockReturnValue(new Promise(r => { resolve = r; }));
  vi.stubGlobal('window', { location: { search: '?snow=1' }, ontouchstart: null, dispatchEvent: vi.fn() });
  const session = initSession(platform);
  const title = mount(new TitleScene());
  title.keyboard.emit('keydown-W');
  resolve({ challenge: encodeChallenge({ v: 1, seed: 17, score: 42 }) });
  await flush();
  expect(title.start.mock.calls).toEqual([['game']]);
  expect(session.runMode).toBe('challenge');
  expect(session.challengeTarget).toBe(42);
});

it('freezes on blur, requires manual resume and removes listeners on shutdown', async () => {
  const { events, gameEvents, keyboard, labels } = mount(new WinterScene());
  await flush();
  events.emit('update', 0, 1000 / 60);
  gameEvents.emit('blur');
  events.emit('update', 0, 5000);
  expect(labels).toContain('Paused');
  expect(labels).toContain('Resume');
  keyboard.emit('keydown', { code: 'KeyP', repeat: false });
  events.emit('update', 0, 1000 / 60);
  expect(labels.at(-1)).toBe('Drag or use WASD to move');
  events.emit('shutdown');
  expect(gameEvents.listenerCount('blur')).toBe(0);
  expect(gameEvents.listenerCount('hidden')).toBe(0);
  expect(events.listenerCount('update')).toBe(0);
});

it('recovers from missing art and cleans up shortcuts on exit', async () => {
  const winter = mount(new WinterScene(), false);
  await flush();
  expect(winter.labels).toContain('Winter could not load');
  winter.keyboard.emit('keydown-ESC');
  expect(winter.start).toHaveBeenCalledWith('title');
  expect(winter.keyboard.listenerCount('keydown-R')).toBe(0);
});

it.each(['normal', 'daily-ranked', 'daily-practice', 'challenge', 'duel'])(
  'preserves %s dispatch across a winter retry and return', async mode => {
    const { session, platform } = boot();
    await Promise.all([session.challengeReady, session.metaReady, session.dailyReady]);
    const run = async () => {
      const view = new TitleScene();
      const title = mount(view);
      if (mode === 'normal') title.keyboard.emit('keydown-ENTER');
      if (mode === 'duel') view['startDuelRun'](128);
      if (mode === 'challenge') session.pendingChallenge = { v: 1, seed: 88, score: 7 };
      if (mode.startsWith('daily')) {
        vi.spyOn(session.daily, 'claimRanked').mockReturnValue(mode === 'daily-ranked');
        view['startDaily']();
      }
      await flush();
      expect(title.start.mock.calls).toEqual([['game']]);
      expect(session.runMode).toBe(mode);
    };
    await run();
    const save = vi.spyOn(platform, 'save');
    const prepare = vi.spyOn(session.mlee, 'prepareRun');
    const claim = vi.spyOn(session.daily, 'claimRanked').mockClear();
    const before = session.sim.snapshot();
    const title = mount(new TitleScene());
    title.keyboard.emit('keydown-W');
    title.keyboard.emit('keydown-W');
    await flush();
    expect(title.start.mock.calls).toEqual([[WINTER_SCENE]]);
    const winter = mount(new WinterScene());
    await flush();
    winter.keyboard.emit('keydown-R');
    await flush();
    expect(winter.labels.filter(t => t === 'Winter session ready')).toHaveLength(2);
    winter.keyboard.emit('keydown-ESC');
    expect(winter.start).toHaveBeenCalledWith('title');
    expect(session.sim.snapshot()).toEqual(before);
    expect(save).not.toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
    expect(claim).not.toHaveBeenCalled();
    await run();
    expect(prepare).toHaveBeenCalledOnce();
  });

it('late Classic save-load completion cannot navigate out of winter', async () => {
  const platform = new FakePlatform();
  let done!: () => void;
  const pending = new Promise<null>(resolve => { done = () => resolve(null); });
  vi.spyOn(platform, 'load').mockReturnValue(pending);
  vi.stubGlobal('window', { location: { search: '?snow=1' }, ontouchstart: null, dispatchEvent: vi.fn() });
  const session = initSession(platform);
  const title = mount(new TitleScene());
  title.keyboard.emit('keydown-W');
  await flush();
  expect(title.start.mock.calls).toEqual([[WINTER_SCENE]]);
  done();
  await Promise.all([session.metaReady, session.dailyReady]);
  expect(title.start).toHaveBeenCalledOnce();
});
