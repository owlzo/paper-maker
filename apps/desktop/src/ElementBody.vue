<script setup lang="ts">
import { ref, watch } from 'vue'
import EquationView from './EquationView.vue'
import PaperTable from './PaperTable.vue'
import { readFigure } from './figures'
import type { ElementKind } from './paperElements'

const props = defineProps<{ kind: ElementKind; data: Record<string, any>; label?: string }>()
const image = ref('')
const broken = ref(false)
watch(() => props.data.asset, async (asset, _, cleanup) => {
  let disposed = false
  let url = ''
  cleanup(() => {
    disposed = true
    if (url) URL.revokeObjectURL(url)
  })
  if (!asset) return
  broken.value = false
  image.value = ''
  try {
    const file = await readFigure(asset)
    if (!disposed) image.value = url = URL.createObjectURL(file)
  } catch {
    if (!disposed) broken.value = true
  }
}, { immediate: true })
</script>

<template>
  <EquationView v-if="kind === 'inlineEquation'" :value="data.value" inline/>
  <div v-else-if="kind === 'equation'" class="equation-line">
    <EquationView :value="data.value"/>
    <span>{{ label }}</span>
  </div>
  <figure v-else-if="kind === 'figure'" class="article-figure">
    <span v-if="broken" class="missing" role="alert">本地图片缺失，请重新选图</span>
    <img v-else-if="image" :src="image" :style="{ width: data.width + '%' }" :alt="data.caption || '插图'" draggable="false" @error="broken = true"/>
    <figcaption>{{ label }}. {{ data.caption }}</figcaption>
  </figure>
  <figure v-else class="article-table">
    <figcaption>{{ label }}. {{ data.caption }}</figcaption>
    <PaperTable :cells="data.cells" :style="data.style"/>
  </figure>
</template>

<style scoped>
figure, .equation-line { margin: 1.15em 0; break-inside: avoid; text-align: center; text-indent: 0; }
img { display: block; height: auto; max-width: 100%; margin: auto; }
.missing { font-size: .9em; color: #964023; }
figcaption { font-size: .9em; line-height: 1.32; overflow-wrap: anywhere; }
.article-figure figcaption { margin-top: .6em; }
.article-table figcaption { margin-bottom: .55em; }
.equation-line { display: grid; align-items: center; grid-template-columns: minmax(0,1fr) auto; gap: .55em; }
.equation-line > span { font-size: .9em; }
</style>
