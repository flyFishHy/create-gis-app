interface VisibilityState {
  readonly status: string;
  readonly ownVisible: boolean;
  readonly visible: boolean;
}

export function projectDescendantVisibility<Node extends VisibilityState>(
  root: Node,
  effectiveVisibility: boolean,
  childrenOf: (node: Node) => readonly Node[]
): readonly {
  node: Node;
  before: boolean;
  after: boolean;
  parentVisible: boolean;
}[] {
  const projection: { node: Node; before: boolean; after: boolean; parentVisible: boolean }[] = [];
  function append(parent: Node, parentVisible: boolean) {
    for (const node of childrenOf(parent)) {
      if (node.status !== 'ready') {
        continue;
      }
      const after = node.ownVisible && parentVisible;
      append(node, after);
      projection.push({ node, before: node.visible, after, parentVisible });
    }
  }
  append(root, effectiveVisibility);
  return projection;
}
