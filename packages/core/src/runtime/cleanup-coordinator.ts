import type { DataServiceImpl } from '../data/data-service.js';
import type { LayerServiceImpl } from '../layers/layer-service.js';
import type { SearchServiceImpl } from '../search/search-service.js';
import type { ResourceScope } from '../types.js';

interface RuntimeCleanupServices {
  readonly data: Pick<DataServiceImpl, 'abortPending' | 'settle'>;
  readonly layers: Pick<LayerServiceImpl, 'abortPending' | 'settle'>;
  readonly search: Pick<SearchServiceImpl, 'dispose'>;
}

export async function cleanupRuntime(
  { data, layers, search }: RuntimeCleanupServices,
  scopes: Iterable<ResourceScope>
): Promise<unknown[]> {
  search.dispose();
  data.abortPending();
  layers.abortPending();
  await data.settle();
  await layers.settle();

  const errors: unknown[] = [];
  for (const scope of scopes) {
    try {
      await scope.dispose();
    } catch (error) {
      errors.push(error);
    }
  }
  return errors;
}
