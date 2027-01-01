<script setup lang="ts">
import type { ColorValue } from './components/ColorPicker'
defineProps<{ items: ColorValue[]; outline: ColorValue; active: number }>()
const areas = [
  [148, 106, 69],
  [334, 85, 49],
  [271, 177, 43]
]
const river = 'M-12 200 Q82 149 132 202 T225 220 C291 171 192 87 249 51 Q285 24 297 -28'
const avenues = [
  'M-10 35 L115 79 L214 100 Q305 119 362 18 L403 -20',
  'M-25 141 L197 60 L441 201',
  'M43 -20 L62 42 L123 150 L177 263',
  'M-10 220 Q69 177 158 169 L282 140 L450 116',
  'M314 -18 L315 123 L345 263',
  'M8 245 L144 134 L186 -15',
  'M42 -12 L125 17 L275 21 L445 75',
  'M195 265 L157 164 L203 59 L213 -10',
  'M451 16 L375 114 L374 132 L410 260'
]
</script>
<template>
  <svg
    class="map"
    viewBox="0 0 434 245"
    preserveAspectRatio="xMidYMid slice"
    aria-label="模拟基站覆盖效果"
  >
    <defs>
      <pattern id="streets" width="98" height="65" patternUnits="userSpaceOnUse">
        <rect width="98" height="65" fill="var(--land)" />
        <path
          stroke="var(--building)"
          stroke-width="5"
          fill="none"
          d="M6 10h16m-16 10h20M40 6v14m12 0V6M67 9h23M67 21h16M8 40v18m11 0V40M28 42h18M60 45h31M59 56h18M35 55h8"
        />
        <path
          fill="none"
          stroke="var(--road)"
          stroke-width="2.4"
          d="M0 1H98M1 0v65M0 30h98M33 0v30m26 0V0M52 30v35M24 30v35M80 45v20"
        />
      </pattern>
      <pattern
        id="city"
        width="98"
        height="65"
        patternUnits="userSpaceOnUse"
        href="#streets"
        patternTransform="rotate(-20)"
      />
      <pattern
        id="city2"
        width="98"
        height="65"
        patternUnits="userSpaceOnUse"
        href="#streets"
        patternTransform="rotate(14)"
      />
    </defs>
    <rect width="434" height="245" fill="url(#city)" />
    <path d="M224 0H434V245H101L251 182L203 68Z" fill="url(#city2)" />
    <g fill="var(--park)">
      <path d="M0 0h59l12 28-30 9-9 30L0 72Z M0 137l33-9 17 33-50 27Z M342 0h47l-21 25-24-4Z" />
      <path
        d="M379 170l32-9 23 8v76h-78l6-21 24-7Z M155 194l53-17 10 16-3 24-43 3Z M202 0l7 36 27 7 14-43Z"
      />
    </g>
    <g fill="none">
      <path :d="river" stroke="var(--road)" stroke-width="26" />
      <path :d="river" stroke="var(--water)" stroke-width="19" />
      <path v-for="d in avenues" :key="'base' + d" :d="d" stroke="var(--curb)" stroke-width="7" />
      <path v-for="d in avenues" :key="d" :d="d" stroke="var(--road)" stroke-width="5" />
    </g>
    <g v-for="([x, y, r], i) in areas" :key="i" :transform="'translate(' + x + ',' + y + ')'">
      <circle
        :r="r"
        :fill="items[i].color"
        :fill-opacity="items[i].opacity"
        :stroke="outline.color"
        :stroke-opacity="outline.opacity"
        stroke-width="2"
      />
      <circle
        v-if="i === active"
        :r="r + 4"
        fill="none"
        :stroke="items[i].color"
        stroke-width="1.5"
        stroke-dasharray="4 4"
      />
      <circle
        r="8"
        :fill="items[i].color"
        stroke="white"
        stroke-width="3"
        style="filter: drop-shadow(0 1px 2px #14396266)"
      />
    </g>
    <g transform="translate(407 28)">
      <circle r="16" fill="var(--card)" />
      <path d="M0 -11 L-7 8 0 5Z" fill="var(--ink)" />
      <path d="M0 -11 L7 8 0 5Z" fill="#9caac0" />
    </g>
  </svg>
</template>
<style scoped>
.map {
  display: block;
  width: 100%;
  height: 240px;
  border-radius: 11px;
  box-shadow: 0 0 0 1px #71819e21;
  --land: #ebedf1;
  --road: #fff;
  --building: #dfe4eb;
  --curb: #d3dae4;
  --park: #c7e6d2;
  --water: #99d6f5;
}
.dark .map {
  --land: #2a3448;
  --road: #44526a;
  --building: #343f55;
  --curb: #263347;
  --park: #2f564e;
  --water: #235985;
}
@media (max-width: 480px) {
  .map {
    height: auto;
    aspect-ratio: 434/245;
  }
}
</style>
