import type { LayerInstance, LayerService, LayerTreeItem } from '@gis-kit/gis-core';

export interface LayerNode {
  layer: LayerInstance;
  children: LayerNode[];
}

/** Retain matching nodes and their ancestors without changing Runtime ordering. */
export function filterLayerTree(nodes: readonly LayerNode[], keyword: string): LayerNode[] {
  const term = keyword.trim().toLocaleLowerCase();
  if (!term) {
    return [...nodes];
  }
  return nodes.flatMap((node) => {
    if ((node.layer.title || node.layer.id).toLocaleLowerCase().includes(term)) {
      return [node];
    }
    const children = filterLayerTree(node.children, term);
    return children.length ? [{ ...node, children }] : [];
  });
}

/** UI order is front-to-back. */
export function layerTree(service: LayerService): LayerNode[] {
  const build = (items: readonly LayerTreeItem[]): LayerNode[] =>
    [...items].reverse().map((item) => ({
      layer: service.get(item.id)!,
      children: build(item.children),
    }));
  return build(service.getTree());
}

export function layerSiblings(nodes: LayerNode[], layer: LayerInstance): LayerNode[] | undefined {
  if (nodes.some((node) => node.layer === layer)) {
    return nodes;
  }
  for (const node of nodes) {
    const siblings = layerSiblings(node.children, layer);
    if (siblings) {
      return siblings;
    }
  }
}

export function moveLayer(service: LayerService, layer: LayerInstance, direction: -1 | 1): void {
  const nodes = layerTree(service);
  const siblings = layerSiblings(nodes, layer);
  const index = siblings?.findIndex((node) => node.layer === layer) ?? -1;
  const target = index < 0 ? undefined : siblings?.[index + direction];
  if (!target) {
    return;
  }
  service.move(layer.id, {
    targetId: target.layer.id,
    position: direction < 0 ? 'after' : 'before',
  });
}

export function reorderRootLayers(
  service: LayerService,
  source: LayerInstance,
  target: LayerInstance,
  after: boolean
): void {
  if (
    source === target ||
    source.parentId !== null ||
    target.parentId !== null ||
    service.get(source.id) !== source ||
    service.get(target.id) !== target
  ) {
    return;
  }
  service.move(source.id, { targetId: target.id, position: after ? 'before' : 'after' });
}
