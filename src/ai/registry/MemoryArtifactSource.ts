/**
 * In-memory ArtifactSource (living-ecosystem-engine task 2.2): tests and
 * hosts that already hold the files. Paths are keys relative to the models root.
 */
import type { ArtifactSource } from './types';

export class MemoryArtifactSource implements ArtifactSource {
  private readonly files = new Map<string, string>();
  /** Paths requested so far, in order (tests check what the registry read). */
  readonly reads: string[] = [];

  constructor(files: Record<string, string> = {}) {
    for (const [path, text] of Object.entries(files)) this.files.set(path, text);
  }

  set(path: string, text: string): this {
    this.files.set(path, text);
    return this;
  }

  delete(path: string): this {
    this.files.delete(path);
    return this;
  }

  async readText(path: string): Promise<string> {
    this.reads.push(path);
    const text = this.files.get(path);
    if (text === undefined) throw new Error('not found');
    return text;
  }
}
