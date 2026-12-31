import { describe, it, expect } from 'vitest';
import { mergeCwds } from '../src/renderer/persistence.js';
import { newLeaf } from '../src/renderer/pane-tree.js';

describe('mergeCwds', () => {
  const leaf = newLeaf();

  it('keeps the last known cwd when a snapshot misses the pane', () => {
    expect(mergeCwds(leaf, { [leaf.id]: '/a' }, {})).toEqual({ [leaf.id]: '/a' });
  });

  it('takes the fresh cwd and drops closed leaves', () => {
    expect(mergeCwds(leaf, { [leaf.id]: '/a', gone: '/x' }, { [leaf.id]: '/b' })).toEqual({
      [leaf.id]: '/b'
    });
  });
});
