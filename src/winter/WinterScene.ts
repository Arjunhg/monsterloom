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
    label(-670, 'WINTER JAM     /     MOVEMENT PREVIEW', 24, '#72ead9');
    label(-586, 'Snowmageddon', 74);
    const clock = label(-465, '', 48);
    const status = label(192, '', 34);
    const detail = label(260, '', 26, '#bcd4ed');
    const button = (y: number, text: string, action: () => void) => {
      const btn = label(y, text, 36, '#092440').setFixedSize(440, 98)
        .setPadding(0, 23, 0, 0).setBackgroundColor('#8fece6').setInteractive({ useHandCursor: true });
      let pressed: number | undefined;
      btn.on('pointerdown', (p: Phaser.Input.Pointer) => { pressed = p.id; });
      btn.on('pointerout', () => { pressed = undefined; });
      btn.on('pointerup', (p: Phaser.Input.Pointer) => {
        if (pressed === p.id) action();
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
    const pause = button(408, 'Pause', toggle);
    const restart = button(530, 'Retry', retry);
    button(652, 'Back to title', exit).setBackgroundColor('#c6ddf6');

    let mascot: Phaser.GameObjects.Image | undefined;
    const render = (state: WinterState) => {
      clearInput();
      run = state.phase === 'ready' ? state.run : undefined;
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
        restart.setText('New session');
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
      if (!e.repeat && e.code === 'KeyP') toggle();
      else if (!e.repeat && !run?.paused) keys.add(e.code);
    };
    const up = (e: KeyboardEvent) => keys.delete(e.code);
    const begin = (p: Phaser.Input.Pointer) => {
      if (run && !run.paused && !drag && p.y < panel.y + 340) drag = { id: p.id, x: p.x, y: p.y };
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
      run.drainFacts();
      const state = run.view();
      const left = Math.ceil((run.rulesDurationTicks - state.tick) / HZ);
      clock.setText(Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0'));
      pause.setVisible(!state.result).setText(run.paused ? 'Resume' : 'Pause');
      status.setText(state.result ? 'Dawn reached' : run.paused ? 'Paused' : 'Drag or use WASD to move');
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
