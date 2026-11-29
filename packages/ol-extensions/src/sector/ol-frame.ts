import type { FrameState } from 'ol/Map.js';

// Keep the renderer-specific FrameState fields together for OL upgrades.
export function readSectorFrame(frame: FrameState) {
  const [width, height] = frame.size;
  const { pixelRatio, viewState } = frame;
  const { extent, opacity } = frame.layerStatesArray[frame.layerIndex];
  const [a, b, c, d, e, f] = frame.coordinateToPixelTransform;

  return {
    width,
    height,
    pixelRatio,
    extent: frame.extent,
    mapId: frame.mapId,
    opacity,
    resolution: viewState.resolution,
    linear: [a, b, c, d],
    translate: [e, f],
    clip: extent?.slice(),
    emptyClip: !!extent && (extent[0] >= extent[2] || extent[1] >= extent[3]),
  };
}
