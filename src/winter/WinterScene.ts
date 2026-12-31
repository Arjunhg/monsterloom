import Phaser from 'phaser';
import { FONT, SCENE, TEX } from '../game/keys';
import { columnLayout, keepFitted } from '../game/layout';
import { WinterSession, type WinterState } from './WinterSession';
import { prepareWinter, winterCatalog } from './data/catalog';

export const WINTER_SCENE = 'snow-preview';

// The preview owns its scene and session. It never launches Classic's HUD or Results.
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

    const label = (y: number, text: string, size: number, color = '#edfbff') => {
      const item = this.add.text(0, y, text, {
        fontFamily: FONT, fontSize: size + 'px', fontStyle: 'bold', color, align: 'center',
      }).setOrigin(0.5);
      panel.add(item);
      return item;
    };
    label(-430, 'WINTER JAM     /     PREVIEW', 27, '#72ead9');
    label(-342, 'Snowmageddon', 76);
    const status = label(56, '', 36);
    const detail = label(133, '', 26, '#bcd4ed');
    const button = (y: number, text: string, action: () => void) => {
      const btn = label(y, text, 36, '#092440').setFixedSize(440, 98)
        .setPadding(0, 23, 0, 0).setBackgroundColor('#8fece6').setInteractive({ useHandCursor: true });
      btn.on('pointerup', action);
      return btn;
    };
    let leaving = false;
    const exit = () => {
      if (leaving) return;
      leaving = true;
      session.close();
      this.scene.start(SCENE.title);
    };
    const retry = () => { if (!leaving) void session.start(); };
    const restart = button(290, 'Retry', retry);
    button(420, 'Back to title', exit).setBackgroundColor('#c6ddf6');

    let mascot: Phaser.GameObjects.Image | undefined;
    const render = (state: WinterState) => {
      restart.setVisible(state.phase !== 'loading');
      mascot?.setVisible(state.phase === 'ready');
      if (state.phase === 'ready') {
        if (!mascot) {
          mascot = this.add.image(0, -145, TEX.playerBody).setScale(4).setTint(0x95ffff);
          panel.add(mascot);
        }
        status.setText('Winter session ready');
        detail.setText('Gameplay in development   /   Seed ' + state.seed);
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
    keyboard?.on('keydown-ESC', exit);
    keyboard?.on('keydown-R', retry);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      leaving = true;
      session.close();
      keyboard?.off('keydown-ESC', exit);
      keyboard?.off('keydown-R', retry);
    });
    retry();
  }
}
