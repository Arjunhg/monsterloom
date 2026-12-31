/**
 * Node ArtifactSource (living-ecosystem-engine task 2.2): reads model files
 * from a folder, for the headless runner (task 10) and tests. Only paths inside
 * the root are read.
 */
import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { isSafeArtifactPath } from '../src/ai/registry/artifactSchema';
import type { ArtifactSource } from '../src/ai/registry/types';

export class FsArtifactSource implements ArtifactSource {
  private readonly root: string;

  /** `root` is the models folder, e.g. `public/models` or an exported artifact folder. */
  constructor(root: string) {
    this.root = resolve(root);
  }

  async readText(path: string): Promise<string> {
    if (!isSafeArtifactPath(path)) throw new Error(`refused unsafe path '${path}'`);
    const full = resolve(this.root, path);
    // Belt and braces: the pattern already rules out "..", but never leave the root.
    if (!full.startsWith(this.root + sep)) throw new Error(`refused path outside the models root '${path}'`);
    return readFile(full, 'utf8');
  }
}
