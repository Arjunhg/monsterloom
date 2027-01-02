import type { WinterCatalog } from '../data/catalog';

type Kind = keyof WinterCatalog['caps'];
export type Ref = Readonly<{ kind: Kind; slot: number; generation: number }>;
export interface Body {
  kind: Kind;
  id: string;
  x: number;
  y: number;
  expires: number | null;
  enemy?: { hp: number; speed: number; damage: number; value: number; radius: number; contactFrom: number };
  shot?: { vx: number; vy: number; remaining: number; damage: number };
  orb?: { value: number; pulled: boolean };
}
export type Entity = Body & { readonly serial: number; readonly ref: Ref };

// A single serial sequence orders all occupied slots, independent of recycle order.
export class Entities {
  private serial = 0;
  private readonly counts = new Map<Kind, number>();
  private readonly slots: { generation: number; entity: Entity | null }[] = [];
  private readonly free: number[] = [];

  constructor(private readonly caps: Readonly<WinterCatalog['caps']>) {}

  add(body: Body): Ref | null {
    const count = this.counts.get(body.kind) ?? 0;
    if (count >= this.caps[body.kind]) return null;
    const slot = this.free.pop() ?? this.slots.length;
    const generation = (this.slots[slot]?.generation ?? 0) + 1;
    const ref = Object.freeze({ kind: body.kind, slot, generation });
    this.slots[slot] = { generation, entity: { ...body, serial: ++this.serial, ref } };
    this.counts.set(body.kind, count + 1);
    return ref;
  }

  get(ref: Ref): Entity | null {
    const cell = this.slots[ref.slot];
    return cell?.generation === ref.generation && cell.entity?.kind === ref.kind ? cell.entity : null;
  }

  release(ref: Ref): boolean {
    if (!this.get(ref)) return false;
    this.slots[ref.slot].entity = null;
    this.free.push(ref.slot);
    this.counts.set(ref.kind, this.counts.get(ref.kind)! - 1);
    return true;
  }

  ordered(): Entity[] {
    return this.slots.flatMap(cell => cell.entity ?? []).sort((a, b) => a.serial - b.serial);
  }

  expire(tick: number) {
    for (const { entity } of this.slots) {
      if (entity && entity.expires !== null && entity.expires <= tick) this.release(entity.ref);
    }
  }

  snapshot() {
    return structuredClone({ serial: this.serial, slots: this.slots, free: this.free });
  }
}
