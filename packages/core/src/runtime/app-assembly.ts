import { LayerServiceImpl } from '../layers/layer-service.js';
import { MapServiceImpl } from '../map/map-service.js';
import { DataServiceImpl } from '../data/data-service.js';
import { EventServiceImpl } from './event-service.js';
import { InteractionServiceImpl } from '../interactions/interaction-service.js';
import { SearchServiceImpl } from '../search/search-service.js';
import { AppContextImpl } from '../context/app-context.js';
import { TimeServiceImpl } from '../temporal/time-service.js';
import { AppStateImpl } from '../state/app-state.js';
import { createSnapshotReader } from '../state/read-snapshot.js';
import type { GISAppOptions, ResourceScope } from '../types.js';

export function assembleApp(resources: ResourceScope, onError: GISAppOptions['onError']) {
  const events = new EventServiceImpl(onError);
  const state = new AppStateImpl(events);
  const search = new SearchServiceImpl(() => state.status, events);
  const map = new MapServiceImpl(state);
  const dependencies = { state, context: () => context };
  const layers = new LayerServiceImpl(map, dependencies, () => time.assertFrameIdle());
  const time: TimeServiceImpl = new TimeServiceImpl(() => layers.playbackLayers(), events);
  const data = new DataServiceImpl(dependencies, (operation) => {
    time.assertFrameIdle();
    layers.batchMutation(() => time.dataWrite(operation), 'data-projection');
  });
  const interactions = new InteractionServiceImpl(dependencies, events);
  const { context, initializeConfig } = AppContextImpl.create({
    time,
    map,
    layers,
    data,
    interactions,
    search,
    events,
    resources,
    state: state.view,
  });
  state.connect(
    createSnapshotReader(
      () => map.snapshot(),
      () => layers.list(),
      () => data.snapshot()
    )
  );
  resources.add(() => data.clear());
  resources.add(
    layers.subscribe((event) => {
      if (event.type !== 'order') {
        time.layersChanged();
      }
    })
  );
  const unsubscribeLayerEvents = layers.subscribe((event) => {
    if (!event.id) {
      return;
    }
    const payload = { layerId: event.id, revision: event.revision };
    if (event.type === 'add') {
      events.emit('layer:added', payload);
    } else if (event.type === 'remove') {
      events.emit('layer:removed', payload);
    } else if (event.type === 'visibility') {
      events.emit('layer:visibility-changed', {
        ...payload,
        visible: event.visible ?? true,
      });
    } else if (event.type === 'update') {
      events.emit('layer:updated', payload);
    }
  });
  resources.add(unsubscribeLayerEvents);
  return {
    context,
    state,
    map,
    layers,
    data,
    interactions,
    search,
    events,
    time,
    initializeConfig,
  };
}
