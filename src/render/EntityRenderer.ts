/**
 * EntityRenderer (design "Rendering"): pooled Images for enemies, player and
 * enemy projectiles, orbs and tokens. Images are created on demand (never more
 * than the store capacity) and never destroyed during a run; unused ones are
 * hidden. Positions are interpolated between prev and current sim positions.
 */
import Phaser from 'phaser';
import { DEPTH, PALETTE, TEX } from '../game/keys';
import { DAMAGE_FAMILIES, FAMILY, FAMILY_COLOURS, FAMILY_COUNT, MAX_RESIST } from '../data/damageFamilies';
import { ENEMY_FLAG, PROJECTILE_SIDE, type RunState } from '../sim/RunState';
import { bossFleeing } from '../sim/behaviours/boss';

/** Family colour by numeric family code (MLEE P1). */
const FAMILY_COLOUR_BY_CODE: readonly number[] = DAMAGE_FAMILIES.map((f) => FAMILY_COLOURS[f]);
/** Sprite tint while burning / chilled (multiplied with the art). */
const BURN_TINT = 0xffa070;
const CHILL_TINT = 0xa8ecff;
/** Tint of player projectiles that carry a burn (Hellmaw darts). */
const BURN_DART_TINT = 0xff9a3d;
/** Resistances below this don't show a rune ring. */
const RUNE_MIN_RESIST = 0.05;
const RUNE_TICKS = 6;

/** Entities further than this outside the camera view are hidden. */
const CULL_MARGIN = 200;
/** Elite glow (Req 22.9): additive gold copy behind the sprite, pulsing. */
const ELITE_GLOW_COLOR = 0xffd23d;
const ELITE_GLOW_SCALE = 1.3;
/** Ghost translucency (base alpha ± flicker). */
const GHOST_ALPHA = 0.6;
const GHOST_FLICKER = 0.12;
/** Bat aiState values (sim contract): 0 approach, 1 telegraph, 2 charging. */
const BAT_TELEGRAPH = 1;
const BAT_CHARGING = 2;
/** Tint per merge tier (index = tier; 0 = untinted). Redder as tier grows so it reads at a glance. */
const TIER_TINT: readonly number[] = [0xffffff, 0xffe2dc, 0xffaaa0, 0xd8605a];

const TOKEN_GLOW_COLOR = 0xffd23d;
/** Boss flee at dawn (Req 24.5): upward offset = speed·t + accel·t² (px, t in ms). */
const BOSS_FLEE_SPEED = 0.25;
const BOSS_FLEE_ACCEL = 0.0015;

const KIND_OTHER = 0;
const KIND_BAT = 1;
const KIND_GHOST = 2;
/** Enemy display width ≈ radius × this (before merge-tier scale). */
const ENEMY_SIZE_PER_RADIUS = 2.4;
const PROJ_SIZE_PER_RADIUS = 2.6;
const MIN_PROJ_SIZE = 10;

class ImagePool {
  readonly items: Phaser.GameObjects.Image[] = [];
  used = 0;
  private lastUsed = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly capacity: number,
    private readonly texture: string,
    private readonly depth: number,
    private readonly additive = false,
  ) {}

  /** Returns the next free image (created on demand), or null if the pool is full. */
  next(): Phaser.GameObjects.Image | null {
    if (this.used >= this.capacity) return null;
    let img = this.items[this.used];
    if (!img) {
      img = this.scene.add.image(0, 0, texOrWhite(this.scene, this.texture)).setDepth(this.depth).setVisible(false);
      if (this.additive) img.setBlendMode(Phaser.BlendModes.ADD);
      this.items.push(img);
    }
    this.used++;
    return img;
  }

  begin(): void {
    this.used = 0;
  }

  /** Hides images that were in use last frame but not this one. */
  end(): void {
    for (let i = this.used; i < this.lastUsed; i++) this.items[i].setVisible(false);
    this.lastUsed = this.used;
  }

  destroy(): void {
    for (const img of this.items) img.destroy();
    this.items.length = 0;
    this.used = this.lastUsed = 0;
  }
}

function texOrWhite(scene: Phaser.Scene, key: string): string {
  return scene.textures.exists(key) ? key : '__WHITE';
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export class EntityRenderer {
  private readonly enemies: ImagePool;
  private readonly eliteGlow: ImagePool;
  private readonly playerProj: ImagePool;
  private readonly enemyProj: ImagePool;
  private readonly orbs: ImagePool;
  private readonly tokens: ImagePool;
  private readonly tokenGlow: ImagePool;
  /** Burning flames over enemies (additive). */
  private readonly statusGlow: ImagePool;
  /** Resistance rune rings. */
  private readonly runes: Phaser.GameObjects.Graphics;
  /** Per enemy type: resolved texture key and base scale (computed lazily). */
  private readonly enemyTex: string[] = [];
  private readonly enemyBase: number[] = [];
  /** Per enemy type: KIND_* render behaviour. */
  private readonly enemyKind: number[];
  private readonly view = new Phaser.Geom.Rectangle();
  /** Frame time when the boss started fleeing (−1 = not fleeing). */
  private fleeStartMs = -1;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly state: RunState,
  ) {
    const s = state;
    this.enemies = new ImagePool(scene, s.enemies.capacity, TEX.particle, DEPTH.enemy);
    this.eliteGlow = new ImagePool(scene, s.enemies.capacity, TEX.particle, DEPTH.enemy - 0.5, true);
    this.enemyKind = s.config.enemies.map((d) =>
      d.behaviour === 'bat' ? KIND_BAT : d.behaviour === 'ghost' || d.noSeparation ? KIND_GHOST : KIND_OTHER,
    );
    this.playerProj = new ImagePool(scene, s.projectiles.capacity, TEX.projectilePlayer, DEPTH.projectile);
    this.enemyProj = new ImagePool(scene, s.projectiles.capacity, TEX.projectileEnemy, DEPTH.projectile + 1);
    this.orbs = new ImagePool(scene, s.orbs.capacity, TEX.orb, DEPTH.orb, true);
    this.tokens = new ImagePool(scene, s.tokens.capacity, TEX.token, DEPTH.orb + 1);
    this.tokenGlow = new ImagePool(scene, s.tokens.capacity, TEX.orb, DEPTH.orb + 0.5, true);
    this.statusGlow = new ImagePool(scene, s.enemies.capacity, TEX.particle, DEPTH.enemy + 0.5, true);
    this.runes = scene.add.graphics().setDepth(DEPTH.enemy - 0.6);
  }

  /** Syncs every pooled image with the sim. `alpha` = interpolation factor, `timeMs` for pulses. */
  render(alpha: number, timeMs: number): void {
    const cam = this.scene.cameras.main;
    const wv = cam.worldView;
    const v = this.view;
    v.setTo(wv.x - CULL_MARGIN, wv.y - CULL_MARGIN, wv.width + CULL_MARGIN * 2, wv.height + CULL_MARGIN * 2);
    this.renderEnemies(alpha, timeMs);
    this.renderProjectiles(alpha);
    this.renderOrbs(timeMs);
    this.renderTokens(timeMs);
  }

  destroy(): void {
    this.enemies.destroy();
    this.eliteGlow.destroy();
    this.playerProj.destroy();
    this.enemyProj.destroy();
    this.orbs.destroy();
    this.tokens.destroy();
    this.tokenGlow.destroy();
    this.statusGlow.destroy();
    this.runes.destroy();
  }

  private inView(x: number, y: number): boolean {
    const v = this.view;
    return x >= v.x && x <= v.right && y >= v.y && y <= v.bottom;
  }

  private resolveEnemyType(typeIndex: number): void {
    const def = this.state.config.enemies[typeIndex];
    const key = def ? TEX.enemy(def.sprite) : '';
    const tex = texOrWhite(this.scene, key);
    if (this.enemyTex[typeIndex] === tex) return;
    this.enemyTex[typeIndex] = tex;
    const frame = this.scene.textures.getFrame(tex);
    const w = Math.max(1, frame ? frame.width : 1);
    this.enemyBase[typeIndex] = ((def?.radius ?? 12) * ENEMY_SIZE_PER_RADIUS) / w;
  }

  private renderEnemies(alpha: number, timeMs: number): void {
    const e = this.state.enemies;
    const px = this.state.player.x;
    const pool = this.enemies;
    const glows = this.eliteGlow;
    pool.begin();
    glows.begin();
    // One shared pulse for all elites (0..1).
    const elitePulse = 0.5 + 0.5 * Math.sin(timeMs * 0.006);
    // Boss flee offset (accelerating upward) once dawn arrives with the boss alive.
    let fleeDy = 0;
    if (bossFleeing(this.state)) {
      if (this.fleeStartMs < 0) this.fleeStartMs = timeMs;
      const t = timeMs - this.fleeStartMs;
      fleeDy = -(BOSS_FLEE_SPEED * t + BOSS_FLEE_ACCEL * t * t);
    } else this.fleeStartMs = -1;
    this.statusGlow.begin();
    this.runes.clear();
    const ids = e.pool.activeIds;
    for (let k = 0; k < e.count; k++) {
      const id = ids[k];
      let x = lerp(e.prevX[id], e.x[id], alpha);
      let y = lerp(e.prevY[id], e.y[id], alpha);
      if (fleeDy !== 0 && (e.flags[id] & ENEMY_FLAG.BOSS) !== 0) y += fleeDy; // dawn: boss flies off (Req 24.5)
      if (!this.inView(x, y)) continue;
      const img = pool.next();
      if (!img) break;
      const type = e.typeId[id];
      // Re-resolve while the texture is missing (BootScene may still be generating).
      if (this.enemyTex[type] === undefined || this.enemyTex[type] === '__WHITE') this.resolveEnemyType(type);
      const tex = this.enemyTex[type];
      if (img.texture.key !== tex) img.setTexture(tex);
      const scale = e.scale[id] * this.enemyBase[type];
      const kind = this.enemyKind[type] ?? KIND_OTHER;
      const flags = e.flags[id];

      // Orientation: bats face their locked direction while telegraphing / charging.
      let rotation = 0;
      let flip = px < x;
      if (kind === KIND_BAT) {
        const ai = e.aiState[id];
        if (ai === BAT_CHARGING && (e.vx[id] !== 0 || e.vy[id] !== 0)) {
          rotation = Math.atan2(e.vy[id], e.vx[id]) + Math.PI / 2;
          flip = false;
        } else if (ai === BAT_TELEGRAPH && (e.aiDirX[id] !== 0 || e.aiDirY[id] !== 0)) {
          rotation = Math.atan2(e.aiDirY[id], e.aiDirX[id]) + Math.PI / 2;
          flip = false;
          x += Math.sin(timeMs * 0.09 + id) * 1.5; // wind-up shiver
        }
      } else if ((flags & ENEMY_FLAG.BOSS) !== 0) {
        flip = false; // symmetric art; flipping would only jitter
      }

      img.setPosition(x, y);
      img.setScale(scale);
      img.setRotation(rotation);
      img.setFlipX(flip);
      img.setAlpha(kind === KIND_GHOST ? GHOST_ALPHA + GHOST_FLICKER * Math.sin(timeMs * 0.005 + id * 1.7) : 1);
      const burning = e.burnTimer[id] > 0;
      // Chilled = slowed and last hit by frost (Swamp Gut's venom slow has its own puddle look).
      const chilled = !burning && e.slowTimer[id] > 0 && e.hitFamily[id] === FAMILY.frost;
      // Hit flash in the damage family's colour (Req 18.1, MLEE Req 3.6; physical stays white).
      if (e.hitFlash[id] > 0) img.setTintFill(FAMILY_COLOUR_BY_CODE[e.hitFamily[id]] ?? 0xffffff);
      else if (burning) img.setTint(BURN_TINT);
      else if (chilled) img.setTint(CHILL_TINT);
      else {
        const tint = TIER_TINT[Math.min(e.tier[id], TIER_TINT.length - 1)] ?? 0xffffff;
        if (tint !== 0xffffff) img.setTint(tint);
        else if (img.isTinted) img.clearTint();
      }
      img.setVisible(true);

      // Burning: a flickering additive flame over the enemy.
      if (burning) {
        const fl = this.statusGlow.next();
        if (fl) {
          const f = 0.5 + 0.5 * Math.sin(timeMs * 0.03 + id * 2.1);
          const size = Math.max(0.6, (e.radius[id] * e.scale[id]) / 10);
          fl.setTint(f > 0.5 ? 0xffb347 : 0xff5a1f);
          fl.setPosition(x + Math.sin(timeMs * 0.02 + id) * 2, y - e.radius[id] * 0.4 * e.scale[id]);
          fl.setScale(size * (1.1 + 0.3 * f));
          fl.setAlpha(0.55 + 0.35 * f);
          fl.setVisible(true);
        }
      }

      // Resistance rune ring in the dominant resisted family's colour (MLEE Req 3.6, 11.4).
      let best = 0;
      let bestF = -1;
      const rb = id * FAMILY_COUNT;
      for (let f = 0; f < FAMILY_COUNT; f++) {
        if (e.resist[rb + f] > best) {
          best = e.resist[rb + f];
          bestF = f;
        }
      }
      if (bestF >= 0 && best >= RUNE_MIN_RESIST) this.drawRune(x, y, e.radius[id] * e.scale[id], bestF, best, timeMs + id * 97);

      // Elite glow (Req 22.9): additive gold silhouette behind the sprite.
      if ((flags & ENEMY_FLAG.ELITE) !== 0) {
        const glow = glows.next();
        if (glow) {
          if (glow.texture.key !== tex) glow.setTexture(tex);
          glow.setTintFill(ELITE_GLOW_COLOR);
          glow.setPosition(x, y);
          glow.setScale(scale * (ELITE_GLOW_SCALE + 0.08 * elitePulse));
          glow.setRotation(rotation);
          glow.setFlipX(flip);
          glow.setAlpha(0.45 + 0.4 * elitePulse);
          glow.setVisible(true);
        }
      }
    }
    pool.end();
    glows.end();
    this.statusGlow.end();
  }

  /** Ring of rune ticks around a resistant enemy; thicker and brighter with more resistance. */
  private drawRune(x: number, y: number, radius: number, family: number, resist: number, timeMs: number): void {
    const g = this.runes;
    const color = FAMILY_COLOUR_BY_CODE[family] ?? 0xffffff;
    const r = radius + 6;
    const strength = Math.min(1, resist / MAX_RESIST);
    g.lineStyle(1.5 + 1.5 * strength, color, 0.35 + 0.45 * strength);
    g.strokeCircle(x, y, r);
    const spin = timeMs * 0.0015;
    g.lineStyle(2, color, 0.6 + 0.3 * strength);
    for (let i = 0; i < RUNE_TICKS; i++) {
      const a = spin + (i / RUNE_TICKS) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      g.lineBetween(x + c * (r - 3), y + s * (r - 3), x + c * (r + 3), y + s * (r + 3));
    }
  }

  private renderProjectiles(alpha: number): void {
    const p = this.state.projectiles;
    this.playerProj.begin();
    this.enemyProj.begin();
    const ids = p.pool.activeIds;
    for (let k = 0; k < p.count; k++) {
      const id = ids[k];
      const x = lerp(p.prevX[id], p.x[id], alpha);
      const y = lerp(p.prevY[id], p.y[id], alpha);
      if (!this.inView(x, y)) continue;
      const enemySide = p.side[id] === PROJECTILE_SIDE.ENEMY;
      const pool = enemySide ? this.enemyProj : this.playerProj;
      const img = pool.next();
      if (!img) continue;
      if (img.texture.key === '__WHITE') {
        const key = enemySide ? TEX.projectileEnemy : TEX.projectilePlayer;
        if (this.scene.textures.exists(key)) img.setTexture(key).clearTint();
        else img.setTint(enemySide ? PALETTE.enemyProjectile : PALETTE.playerRim);
      }
      // Hellmaw darts carry a burn: tint them fiery (MLEE P1).
      if (!enemySide && img.texture.key !== '__WHITE') {
        if (p.burnDps[id] > 0) img.setTint(BURN_DART_TINT);
        else if (img.isTinted) img.clearTint();
      }
      const w = Math.max(1, img.frame.width);
      img.setPosition(x, y);
      img.setScale(Math.max(MIN_PROJ_SIZE, p.radius[id] * PROJ_SIZE_PER_RADIUS) / w);
      if (p.vx[id] !== 0 || p.vy[id] !== 0) img.setRotation(Math.atan2(p.vy[id], p.vx[id]));
      img.setVisible(true);
    }
    this.playerProj.end();
    this.enemyProj.end();
  }

  private renderOrbs(timeMs: number): void {
    const o = this.state.orbs;
    const pool = this.orbs;
    pool.begin();
    const ids = o.pool.activeIds;
    for (let k = 0; k < o.count; k++) {
      const id = ids[k];
      const x = o.x[id];
      const y = o.y[id];
      if (!this.inView(x, y)) continue;
      const img = pool.next();
      if (!img) break;
      if (img.texture.key === '__WHITE') {
        if (this.scene.textures.exists(TEX.orb)) img.setTexture(TEX.orb).clearTint();
        else img.setTint(PALETTE.orb);
      }
      // Bigger orbs (merged by the cap) render a little larger; slight pulse.
      const size = 1 + Math.min(0.8, Math.log10(1 + o.value[id]) * 0.35);
      img.setPosition(x, y);
      img.setScale(size * (1 + 0.12 * Math.sin(timeMs * 0.008 + id)));
      img.setVisible(true);
    }
    pool.end();
  }

  private renderTokens(timeMs: number): void {
    const t = this.state.tokens;
    const pool = this.tokens;
    pool.begin();
    this.tokenGlow.begin();
    const ids = t.pool.activeIds;
    for (let k = 0; k < t.count; k++) {
      const id = ids[k];
      const x = t.x[id];
      const y = t.y[id];
      if (!this.inView(x, y)) continue;
      const img = pool.next();
      if (!img) break;
      if (img.texture.key === '__WHITE' && this.scene.textures.exists(TEX.token)) img.setTexture(TEX.token);
      const by = y + Math.sin(timeMs * 0.004 + id) * 4;
      const pulse = Math.sin(timeMs * 0.006 + id);
      img.setPosition(x, by);
      img.setScale(1.4 * (1 + 0.06 * pulse));
      img.setVisible(true);
      // Soft gold halo so tokens stand out from energy orbs.
      const glow = this.tokenGlow.next();
      if (glow) {
        if (glow.texture.key === '__WHITE' && this.scene.textures.exists(TEX.orb)) glow.setTexture(TEX.orb);
        glow.setTint(TOKEN_GLOW_COLOR);
        glow.setPosition(x, by);
        glow.setScale(3.2 + 0.4 * pulse);
        glow.setAlpha(0.55 + 0.25 * pulse);
        glow.setVisible(true);
      }
    }
    pool.end();
    this.tokenGlow.end();
  }
}
