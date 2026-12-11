export const PALETTE_STRIDE = 12;
export const PALETTE_WORDS = PALETTE_STRIDE / Uint32Array.BYTES_PER_ELEMENT;
export const COLOR_OFFSET = 0;
export const ALPHA_OFFSET = 3;
export const RULE_OFFSET = 4;
export const EDGE_FLAGS_OFFSET = 8;
export const RULE_WORD = RULE_OFFSET / Uint32Array.BYTES_PER_ELEMENT;
export const EDGE_FLAGS_WORD = EDGE_FLAGS_OFFSET / Uint32Array.BYTES_PER_ELEMENT;

export const EDGE_LEFT = 1;
export const EDGE_BOTTOM = 2;
export const EDGE_RIGHT = 4;
export const EDGE_TOP = 8;
export const EDGE_MASK = 0x0f;
export const SAME_RULE_SHIFT = 4;
