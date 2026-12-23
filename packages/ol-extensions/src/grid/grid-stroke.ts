import {
  EDGE_BOTTOM,
  EDGE_TOP,
  EDGE_LEFT,
  EDGE_RIGHT,
  EDGE_LB,
  EDGE_RB,
  EDGE_RT,
  EDGE_LT,
  SAME_RULE_SHIFT,
} from './grid-palette-format.js';

// Signed distances to the real rectangle, in CSS pixels, in L/B/R/T order.
export type EdgeDistances = readonly [number, number, number, number];

function diagonal(left: boolean, bottom: boolean) {
  if (left) {
    return bottom ? EDGE_LB : EDGE_LT;
  }
  return bottom ? EDGE_RB : EDGE_RT;
}

function ownsX(mask: number, left: boolean, distance: number, edges: EdgeDistances) {
  const bottom = left ? EDGE_LB : EDGE_RB;
  const top = left ? EDGE_LT : EDGE_RT;
  return !(mask & bottom && edges[1] < distance) && !(mask & top && edges[3] < distance);
}

function ownsY(mask: number, bottom: boolean, distance: number, edges: EdgeDistances) {
  const left = bottom ? EDGE_LB : EDGE_LT;
  const right = bottom ? EDGE_RB : EDGE_RT;
  // At equal distance the horizontal expansion owns the sample.
  return !(mask & left && edges[0] <= distance) && !(mask & right && edges[2] <= distance);
}

function adjacentSides([left, bottom, right, top]: EdgeDistances) {
  const xx = (Number(left < 0) * EDGE_LEFT) | (Number(right <= 0) * EDGE_RIGHT);
  const yy = (Number(bottom < 0) * EDGE_BOTTOM) | (Number(top <= 0) * EDGE_TOP);
  return [xx, yy];
}

export function ownsSample(edges: EdgeDistances, flags: number, filter: number): boolean {
  const [left, bottom, right, top] = edges;
  const mask = filter === 0 ? flags : flags >>> SAME_RULE_SHIFT;
  const [xx, yy] = adjacentSides(edges);
  if (mask & (xx | yy)) {
    return false;
  }
  if (xx && yy) {
    return !(mask & diagonal(left < 0, bottom < 0));
  }
  if (xx) {
    return ownsX(mask, left < 0, -Math.min(left, right), edges);
  }
  if (yy) {
    return ownsY(mask, bottom < 0, -Math.min(bottom, top), edges);
  }
  return true;
}
