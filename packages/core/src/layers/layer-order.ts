import type { LayerMoveIntent, LayerTreeItem } from '../types/layer.js';

export function projectLayerZIndices<Leaf extends { readonly zIndex: number }>(
  leaves: readonly Leaf[],
  base: number
): readonly { leaf: Leaf; before: number; after: number }[] {
  return leaves
    .map((leaf) => ({ leaf, before: leaf.zIndex }))
    .sort((left, right) => left.before - right.before)
    .map((entry, index) => ({ ...entry, after: base + index / leaves.length }));
}

export function planLayerMove(
  roots: readonly LayerTreeItem[],
  source: { id: string; parentId: string | null },
  intent: LayerMoveIntent
): { ids: string[]; emptyGroupZIndices: ReadonlyMap<string, number> } {
  const ids: string[] = [];
  const emptyGroupZIndices = new Map<string, number>();
  let leafCount = 0;

  function append(nodes: readonly LayerTreeItem[], parentId: string | null) {
    let siblings = nodes;
    if (parentId === source.parentId) {
      const withoutSource = nodes.filter(({ id }) => id !== source.id);
      const target = withoutSource.findIndex(({ id }) => id === intent.targetId);
      withoutSource.splice(
        target + (intent.position === 'after' ? 1 : 0),
        0,
        nodes.find(({ id }) => id === source.id)!
      );
      siblings = withoutSource;
    }
    for (const node of siblings) {
      if (node.kind === 'leaf') {
        leafCount++;
      } else {
        const before = leafCount;
        append(node.children, node.id);
        if (leafCount === before) {
          // Empty subtrees occupy the gap between two rendered leaf layers.
          emptyGroupZIndices.set(node.id, leafCount - 0.5);
        }
      }
      ids.push(node.id);
    }
  }

  append(roots, null);
  return { ids, emptyGroupZIndices };
}
