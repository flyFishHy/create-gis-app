import { expect, it, vi } from 'vitest';
import Layer from 'ol/layer/Layer.js';
import { createLayerHandle } from '../src/layers/common/create-layer-handle.js';

function fixture(cancel: boolean) {
  const controller = new AbortController();
  const layer = new Layer({});
  const order: string[] = [];
  const handle = createLayerHandle(
    layer,
    { id: 'test', type: 'custom' },
    {
      prepareHighlight: () => ({
        apply() {
          order.push('overlay');
        },
        rollback() {
          order.push('restore overlay');
        },
      }),
      async applyStyleAsync() {
        order.push('style');
        if (cancel) {
          controller.abort();
        }
        return {
          commit() {
            order.push('commit');
          },
          async rollback() {
            order.push('restore style');
          },
        };
      },
    }
  );
  if (!handle.commitUpdateAsync) {
    throw new Error('Missing async hook');
  }
  return { order, layer, handle, update: handle.commitUpdateAsync, signal: controller.signal };
}

it('rolls back combined highlight updates', async () => {
  const { order, layer, handle, update, signal } = fixture(false);
  expect(handle.capabilities?.opacity).toBeDefined();
  vi.spyOn(layer, 'setVisible').mockImplementationOnce(() => {
    throw new Error('write failed');
  });
  await expect(
    update(
      { visible: false, style: { strokeWidth: 1 }, highlightStyle: { strokeWidth: 3 } },
      signal
    )
  ).rejects.toThrow('write failed');
  expect(order).toEqual(['style', 'overlay', 'restore overlay', 'restore style']);
});

it('restores an applied style if aborted before common commit', async () => {
  const { order, update, signal } = fixture(true);
  await expect(update({ style: {}, highlightStyle: null }, signal)).rejects.toThrow();
  expect(order).toEqual(['style', 'restore style']);
});

it('skips asynchronous style work for highlight-only changes', async () => {
  const { order, update, signal } = fixture(false);
  await update({ highlightStyle: null }, signal);
  expect(order).toEqual(['overlay']);
  await update({ style: {}, highlightStyle: { strokeWidth: 2 } }, signal);
  expect(order).toEqual(['overlay', 'style', 'overlay', 'commit']);
});
