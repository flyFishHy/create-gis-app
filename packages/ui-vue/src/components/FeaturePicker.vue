<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue';
import type { FeaturePickCandidate, FeaturePickState } from '@gis-kit/gis-core';
import { useAppState } from '../use-app-state.js';
import { useGISApp } from '../use-gis-app.js';
import { useGISUI } from '../use-gis-ui.js';
import ScrollArea from './ScrollArea.vue';
import SvgIcon from './SvgIcon.vue';

const app = useGISApp();
const ui = useGISUI();
const id = useId();
const pick = shallowRef<FeaturePickState>();
const layers = useAppState((snapshot) => snapshot.layers);
const layerTitles = computed(() => new Map(layers.value.map((layer) => [layer.id, layer.title])));
const pageSize = 15;
const query = ref('');
const page = ref(0);
const overlay = ref<HTMLElement>();
const surface = ref<HTMLElement>();
const nativeTarget = shallowRef<HTMLElement>();
const position = shallowRef({ left: '0px', top: '0px', '--gis-ui-map-popup-anchor-x': '50%' });
const tailSide = ref<'top' | 'bottom'>();
let unregister: (() => void) | undefined;
let removeNativePopup: (() => void) | undefined;

onMounted(() => {
  unregister = app.interactions.registerFeaturePicker((value) => {
    query.value = '';
    page.value = 0;
    pick.value = value;
  });
});
onBeforeUnmount(() => {
  unregister?.();
  removeNativePopup?.();
});

watch(
  () => pick.value?.anchor,
  (anchor) => {
    removeNativePopup?.();
    removeNativePopup = undefined;
    nativeTarget.value = undefined;
    if (!anchor || !app.map.isReady) {
      return;
    }
    const element = document.createElement('div');
    element.className = 'gis-ui-feature-picker-native';
    removeNativePopup = app.map.addPopupOverlay(element, anchor);
    if (removeNativePopup) {
      nativeTarget.value = element;
    }
  },
  { flush: 'sync' }
);

watch(
  [pick, query, page],
  ([value], [previousPick]) => {
    const host = overlay.value,
      panel = surface.value;
    if (!value || !host || !panel) {
      return;
    }
    if (!nativeTarget.value) {
      const [pixelX, pixelY] = value.pixel;
      const gap = 8;
      const { offsetWidth: width, offsetHeight: height } = panel;
      const clamp = (coordinate: number, available: number, size: number) =>
        Math.max(0, Math.min(coordinate, available - size));
      const left = clamp(pixelX - width / 2, host.clientWidth, width);
      const above = pixelY - gap - height;
      const top = clamp(
        above >= 0 || pixelY > host.clientHeight / 2 ? above : pixelY + gap,
        host.clientHeight,
        height
      );
      position.value = {
        left: `${left}px`,
        top: `${top}px`,
        '--gis-ui-map-popup-anchor-x': `${pixelX - left}px`,
      };
      tailSide.value = top >= pixelY ? 'top' : top + height <= pixelY ? 'bottom' : undefined;
    }
    if (value.status === 'choices' && value !== previousPick) {
      panel
        .querySelector<HTMLButtonElement>('.gis-ui-feature-picker-choice')
        ?.focus({ preventScroll: true });
    }
  },
  { flush: 'post' }
);

function title(candidate: FeaturePickCandidate, index: number): string {
  const label = [
    candidate.title,
    candidate.properties?.name,
    candidate.properties?.title,
    candidate.properties?.label,
    candidate.id,
  ].find((value) => (typeof value === 'string' && value.trim()) || typeof value === 'number');
  return label === undefined
    ? `${ui.locale.t('featurePicker.untitled')} ${index + 1}`
    : String(label);
}

interface Choice {
  candidate: FeaturePickCandidate;
  key: string;
  title: string;
  layerTitle: string;
  searchText: string;
}

const choices = computed(() => {
  const groups = new Map<string, Choice[]>();
  const identities = new Map<string, number>();
  if (pick.value?.status !== 'choices') {
    return [];
  }
  for (const [index, candidate] of pick.value.candidates.entries()) {
    const { layerId, featureKey, id: featureId } = candidate;
    const layerTitle = layerTitles.value.get(layerId) || layerId;
    const label = title(candidate, index);
    const identity = JSON.stringify([
      candidate.source,
      layerId,
      featureKey !== undefined ? ['key', featureKey] : [typeof featureId, featureId ?? index],
    ]);
    const occurrence = identities.get(identity) ?? 0;
    identities.set(identity, occurrence + 1);
    const choice = {
      candidate,
      key: identity + ':' + occurrence,
      title: label,
      layerTitle,
      searchText: [label, featureId, layerTitle, layerId].join(' ').toLocaleLowerCase(),
    };
    const group = groups.get(layerId);
    if (group) {
      group.push(choice);
    } else {
      groups.set(layerId, [choice]);
    }
  }
  return Array.from(groups.values()).flat();
});
const hasSearch = computed(() => choices.value.length > pageSize);
const matches = computed(() => {
  const term = query.value.trim().toLocaleLowerCase();
  return term ? choices.value.filter((choice) => choice.searchText.includes(term)) : choices.value;
});
const pageCount = computed(() => Math.max(1, Math.ceil(matches.value.length / pageSize)));
const pageChoices = computed(() =>
  matches.value.slice(page.value * pageSize, (page.value + 1) * pageSize)
);
function startsGroup(choice: Choice, index: number) {
  return (
    hasSearch.value && pageChoices.value[index - 1]?.candidate.layerId !== choice.candidate.layerId
  );
}
watch(query, () => {
  page.value = 0;
});
watch(
  [query, page],
  () => {
    const viewport = surface.value?.querySelector<HTMLElement>('.gis-ui-scroll-viewport');
    if (viewport) {
      viewport.scrollTop = 0;
    }
  },
  { flush: 'post' }
);
function changePage(offset: number) {
  page.value = Math.max(0, Math.min(page.value + offset, pageCount.value - 1));
}

function focusMap() {
  overlay.value?.parentElement
    ?.querySelector<HTMLElement>('.gis-ui-map-viewport')
    ?.focus({ preventScroll: true });
}

function cancel() {
  focusMap();
  app.interactions.cancelFeaturePick();
}

function choose(candidate: FeaturePickCandidate) {
  if (pick.value?.status !== 'choices' || !pick.value.candidates.includes(candidate)) {
    return;
  }
  focusMap();
  const { title: _title, ...feature } = candidate;
  app.interactions.select({ feature });
}
</script>

<template>
  <div v-if="pick" ref="overlay" class="gis-ui-feature-picker-overlay">
    <Teleport :to="nativeTarget ?? 'body'" :disabled="!nativeTarget">
      <section
        ref="surface"
        class="gis-ui-feature-picker"
        :class="{ 'gis-ui-feature-picker-notice': pick.status !== 'choices' }"
        :role="pick.status === 'choices' ? 'dialog' : undefined"
        :aria-labelledby="pick.status === 'choices' ? id : undefined"
        :style="nativeTarget ? undefined : position"
        v-bind="{ 'data-popup-tail': nativeTarget ? undefined : tailSide }"
        @pointerdown.stop
        @click.stop
        @dblclick.stop
        @wheel.stop
        @keydown.esc.stop.prevent="cancel"
      >
        <span class="gis-ui-feature-picker-surface" aria-hidden="true" />
        <header>
          <strong v-if="pick.status === 'choices'" :id="id"
            >{{ ui.locale.t('featurePicker.title') }} ({{ pick.candidates.length }})</strong
          >
          <span v-else role="status">{{
            ui.locale.t(
              pick.status === 'loading' ? 'featurePicker.loading' : 'featurePicker.failed'
            )
          }}</span>
          <button
            type="button"
            class="gis-ui-feature-picker-close"
            :aria-label="ui.locale.t('editor.cancel')"
            @click="cancel"
          >
            <SvgIcon name="close" :size="14" />
          </button>
        </header>
        <p v-if="pick.status === 'choices' && pick.incomplete" role="status">
          {{ ui.locale.t('featurePicker.failed') }}
        </p>
        <template v-if="pick.status === 'choices'">
          <div v-if="hasSearch" class="gis-ui-feature-picker-search">
            <input
              v-model="query"
              type="search"
              :placeholder="ui.locale.t('featurePicker.search')"
              :aria-label="ui.locale.t('featurePicker.search')"
            />
            <small role="status"
              >{{ ui.locale.t('featurePicker.results') }} {{ matches.length }}</small
            >
          </div>
          <ScrollArea v-if="matches.length" class="gis-ui-feature-picker-list">
            <ul>
              <li v-for="(choice, index) in pageChoices" :key="choice.key">
                <strong v-if="startsGroup(choice, index)" class="gis-ui-feature-picker-group">
                  {{ choice.layerTitle }}
                </strong>
                <button
                  type="button"
                  class="gis-ui-feature-picker-choice"
                  @click="choose(choice.candidate)"
                >
                  <span>{{ choice.title }}</span>
                  <small v-if="!hasSearch">{{ choice.layerTitle }}</small>
                </button>
              </li>
            </ul>
          </ScrollArea>
          <p v-else>{{ ui.locale.t('featurePicker.empty') }}</p>
          <footer v-if="pageCount > 1" class="gis-ui-feature-picker-pages">
            <button type="button" :aria-disabled="page === 0" @click="changePage(-1)">
              {{ ui.locale.t('featurePicker.previous') }}
            </button>
            <span aria-live="polite">{{ page + 1 }} / {{ pageCount }}</span>
            <button type="button" :aria-disabled="page + 1 === pageCount" @click="changePage(1)">
              {{ ui.locale.t('featurePicker.next') }}
            </button>
          </footer>
        </template>
      </section>
    </Teleport>
  </div>
</template>
