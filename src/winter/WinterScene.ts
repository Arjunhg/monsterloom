import Phaser from 'phaser';
import { FONT, SCENE, TEX } from '../game/keys';
import { columnLayout, keepFitted } from '../game/layout';
import { WinterSession, type WinterState } from './WinterSession';
import { prepareWinter, winterCatalog } from './data/catalog';
import { HZ, VIEW, type WinterRun } from './core/WinterRun';

export const WINTER_SCENE = 'snow-preview';

export class WinterScene extends Phaser.Scene {
  constructor() {
    super(WINTER_SCENE);
  }

  create(): void {
    this.cameras.main.setBackgroundColor('#081b35');
    const panel = this.add.container(0, 0);
    const layout = () => {
      const { width, height } = columnLayout(this);
      panel.setPosition(width / 2, height / 2);
    };
    layout();
    keepFitted(this, layout);
    const field = this.add.graphics();
    panel.add(field);
    const label = (y: number, text: string, size: number, color = '#edfbff') => {
      const item = this.add.text(0, y, text, {
        fontFamily: FONT, fontSize: size + 'px', fontStyle: 'bold', color, align: 'center',
      }).setOrigin(0.5);
      panel.add(item);
      return item;
    };
    label(-719, 'SNOWMAGEDDON    /    COMBAT PREVIEW', 24, '#72ead9');
    const clock = label(-645, '', 54);
    const status = label(475, '', 30);
    const detail = label(-570, '', 29, '#bcd4ed');
    const loadout = label(535, '', 24, '#9fe8ff');
    const button = (y: number, text: string, action: () => void) => {
      const btn = label(y, text, 36, '#092440').setFixedSize(440, 98)
        .setPadding(0, 23, 0, 0).setBackgroundColor('#8fece6').setInteractive({ useHandCursor: true });
      let pressed: number | undefined;
      let pressedOffer: WinterRun['offer'];
      btn.on('pointerdown', (p: Phaser.Input.Pointer) => { pressed = p.id; pressedOffer = run?.offer; });
      btn.on('pointerout', () => { pressed = undefined; });
      btn.on('pointerup', (p: Phaser.Input.Pointer) => {
        if (pressed === p.id && pressedOffer === run?.offer) action();
        pressed = undefined;
      });
      return btn;
    };

    let run: WinterRun | undefined;
    let leaving = false;
    let drag: { id: number; x: number; y: number } | undefined;
    const keys = new Set<string>();
    const clearInput = () => {
      drag = undefined;
      keys.clear();
    };
    const exit = () => {
      if (leaving) return;
      leaving = true;
      session.close();
      this.scene.start(SCENE.title);
    };
    const retry = () => { if (!leaving) void session.start(); };
    const toggle = () => {
      if (!run || run.result) return;
      clearInput();
      if (run.paused) {
        run.command({ kind: 'resume', reason: 'blur' });
        run.command({ kind: 'resume', reason: 'user' });
      } else run.command({ kind: 'pause', reason: 'user' });
    };
    const control = (x: number, text: string, action: () => void) =>
      button(660, text, action).setPosition(x, 660).setFixedSize(188, 98);
    const pause = control(-210, 'Pause', toggle);
    const restart = control(0, 'Retry', retry);
    control(210, 'Title', exit).setBackgroundColor('#c6ddf6');

    const name = (part: string) => part.split('_').map(w => w[0].toUpperCase() + w.slice(1)).join(' ');
    let displayed: WinterRun['offer'];
    const choose = (index: number) => {
      if (!run || !displayed || displayed !== run.offer) return;
      if (run.command({ kind: 'choose', offer: displayed.id, index })) {
        displayed = undefined;
        clearInput();
      }
    };
    const cards = [0, 1, 2].map(index => button(170 + index * 116, '', () => choose(index))
      .setFixedSize(660, 98).setVisible(false));
    const sparks: { x: number; y: number; end: number; color: number }[] = [];

    let mascot: Phaser.GameObjects.Image | undefined;
    const render = (state: WinterState) => {
      clearInput();
      run = state.phase === 'ready' ? state.run : undefined;
      displayed = undefined;
      sparks.length = 0;
      cards.forEach(card => card.setVisible(false));
      loadout.setText('');
      field.clear();
      clock.setText('');
      pause.setVisible(!!run);
      restart.setVisible(state.phase !== 'loading');
      mascot?.setVisible(!!run);
      if (state.phase === 'ready') {
        if (!mascot) {
          mascot = this.add.image(0, 0, TEX.playerBody).setScale(2).setTint(0x95ffff);
          panel.add(mascot);
        }
        status.setText('Winter session ready');
        detail.setText('Seed ' + state.seed + '   /   Rules ' + state.rules.hash);
        restart.setText('Retry');
      } else if (state.phase === 'error') {
        status.setText('Winter could not load');
        detail.setText('Retry or return to the main menu.');
        restart.setText('Retry');
      } else {
        status.setText('Loading winter…');
        detail.setText('');
      }
    };
    const session = new WinterSession(
      async () => prepareWinter(winterCatalog(), 'normal', id => this.textures.exists(id)),
      () => crypto.getRandomValues(new Uint32Array(1))[0],
      render,
    );
    const keyboard = this.input.keyboard;
    const down = (e: KeyboardEvent) => {
      if (!e.repeat && /^Digit[123]$/.test(e.code)) choose(Number(e.code.slice(-1)) - 1);
      else if (!e.repeat && e.code === 'KeyP') toggle();
      else if (!e.repeat && !run?.paused) keys.add(e.code);
    };
    const up = (e: KeyboardEvent) => keys.delete(e.code);
    const begin = (p: Phaser.Input.Pointer) => {
      if (run && !run.paused && !drag && p.y < panel.y + 590) drag = { id: p.id, x: p.x, y: p.y };
    };
    const stop = (p: Phaser.Input.Pointer) => { if (drag?.id === p.id) drag = undefined; };
    const blur = () => {
      clearInput();
      run?.command({ kind: 'pause', reason: 'blur' });
    };
    const held = (code: string, arrow: string) => Number(keys.has(code) || keys.has(arrow));
    const frame = (_time: number, ms: number) => {
      if (!run || !mascot || leaving) return;
      const pointer = drag && this.input.manager.pointers[drag.id];
      if (drag && pointer?.isDown) run.move((pointer.x - drag.x) / 80, (pointer.y - drag.y) / 80);
      else run.move(held('KeyD','ArrowRight') - held('KeyA','ArrowLeft'),
        held('KeyS','ArrowDown') - held('KeyW','ArrowUp'));
      run.advance(ms);
      const batch = run.drainFacts();
      for (const f of [...batch.impacts, ...batch.reliable]) {
        if (f.cause === 'hit' || f.cause === 'pickup' || f.cause === 'hurt')
          sparks.push({ x: f.x, y: f.y, end: f.tick + 10, color:
            f.cause === 'hurt' ? 0xff5688 : f.cause === 'pickup' ? 0xffd75d : 0xb1ffff });
      }
      const state = run.view();
      const left = Math.ceil((run.rulesDurationTicks - state.tick) / HZ);
      clock.setText(Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0'));
      const paused = state.blur || state.user;
      pause.setVisible(!state.result && (!state.offer || paused)).setText(paused ? 'Resume' : 'Pause');
      if (state.offer !== displayed || paused) clearInput();
      displayed = paused ? undefined : state.offer;
      cards.forEach((card, index) => {
        const id = displayed?.options[index];
        card.setVisible(!!id);
        if (!id) return;
        const pair = displayed?.partner === id;
        const color = pair ? '#ffda89' : '#8fece6';
        if (card.style?.backgroundColor !== color) card.setBackgroundColor(color);
        card
          .setText((index + 1) + '   ' + name(id) + '   L' + ((state.parts[id] ?? 0) + 1) + (pair ? '  + Pair' : ''));
      });
      detail.setText('HP ' + state.hp + '     /     Energy ' + state.energy + ' of ' + state.cost +
        '     /     Kills ' + state.kills);
      loadout.setText(Object.entries(state.parts).map(([id, n]) => name(id).split(' ').pop() + ' ' + n).join('   ·   '));
      status.setText(state.result ? state.result.outcome === 'defeat' ? 'Defeated' : 'Dawn reached'
        : paused ? 'Paused' : displayed ? 'Pick a part  ·  Tap or press 1–3'
        : 'Drag or use WASD to move');
      mascot.setFlipX(state.facing < 0);
      // World-anchored snow gives motion feedback while the camera follows the player.
      field.clear();
      const wrap = (v: number, span: number) => v - Math.floor(v / span) * span - span / 2;
      for (let i = 0; i < 110; i++) {
        const x = wrap(i * 273 - state.x, VIEW.width);
        const y = wrap(i * 431 - state.y, VIEW.height);
        field.fillStyle(0xb8f6ff, Math.abs(y) < 150 ? 0.65 : 0.2);
        field.fillCircle(x, y, 1 + i % 4);
      }
      // Temporary combat readout until the authored winter rigs and effects land.
      for (const actor of run.actors()) {
        const x = Math.round(actor.x - state.x), y = Math.round(actor.y - state.y);
        if (Math.abs(x) > VIEW.width / 2 || Math.abs(y) > VIEW.height / 2) continue;
        if (actor.kind === 'projectiles' || actor.kind === 'orbs') {
          const orb = actor.kind === 'orbs';
          const color = orb ? 0xffc04d : 0x3eefd8;
          field.fillStyle(color, 0.24).fillCircle(x, y, 17);
          field.fillStyle(color).fillCircle(x, y, orb ? 10 : 8);
          field.fillStyle(0xffffff).fillCircle(x - 2, y - 2, 3);
        } else if (actor.kind === 'drifts') {
          field.fillStyle(0xffc04d).fillCircle(x, y, 28);
          field.fillStyle(0xe4f9ff).fillCircle(x, y - 8, 23);
        } else {
          const r = actor.kind === 'boss' ? 46 : actor.id === 'snow_imp' ? 16 : 22;
          const color = actor.kind === 'special' ? 0xd78aff : r === 16 ? 0xff718b : 0xf4a477;
          field.fillStyle(0x061023).fillCircle(x, y, r + 4);
          field.fillStyle(color).fillCircle(x, y, r);
          for (const sign of [-1, 1]) {
            field.fillCircle(x + sign * r * 0.7, y - r * 0.8, r * 0.4);
            field.fillStyle(0x151132).fillCircle(x + sign * r * 0.4, y - 2, r * 0.23);
            field.fillStyle(color);
          }
        }
      }
      for (let i = sparks.length - 1; i >= 0; i--) {
        const f = sparks[i], remaining = f.end - state.tick;
        if (remaining <= 0) { sparks.splice(i, 1); continue; }
        field.fillStyle(f.color, remaining / 14);
        field.fillCircle(f.x - state.x, f.y - state.y, 36 - remaining * 2);
      }
    };
    keyboard?.on('keydown', down);
    keyboard?.on('keyup', up);
    keyboard?.on('keydown-ESC', exit);
    keyboard?.on('keydown-R', retry);
    this.input.on('pointerdown', begin);
    this.input.on('pointerup', stop);
    this.input.on('pointerupoutside', stop);
    this.game.events.on(Phaser.Core.Events.BLUR, blur);
    this.game.events.on(Phaser.Core.Events.HIDDEN, blur);
    this.events.on(Phaser.Scenes.Events.UPDATE, frame);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      leaving = true;
      session.close();
      keyboard?.off('keydown', down);
      keyboard?.off('keyup', up);
      keyboard?.off('keydown-ESC', exit);
      keyboard?.off('keydown-R', retry);
      this.input.off('pointerdown', begin);
      this.input.off('pointerup', stop);
      this.input.off('pointerupoutside', stop);
      this.game.events.off(Phaser.Core.Events.BLUR, blur);
      this.game.events.off(Phaser.Core.Events.HIDDEN, blur);
      this.events.off(Phaser.Scenes.Events.UPDATE, frame);
    });
    retry();
  }
}
