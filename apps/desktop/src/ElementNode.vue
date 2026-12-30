<script setup lang="ts">
import { NodeViewWrapper, nodeViewProps } from '@tiptap/vue-3'
import { computed } from 'vue'
import { Pencil } from 'lucide-vue-next'
import ElementBody from './ElementBody.vue'
import { names, type ElementKind } from './paperElements'
const props = defineProps(nodeViewProps)
const kind = computed(() => props.node.type.name as ElementKind)
const inline = computed(() => kind.value === 'inlineEquation')
function edit(event?: MouseEvent) {
  const at = props.getPos()
  if (at != null) props.extension.options.edit(at, event)
}
</script>

<template>
  <NodeViewWrapper :as="inline ? 'span' : 'div'" class="edit-element" :class="{ inline, selected }"
    :data-target-id="inline ? undefined : node.attrs.uid"
    contenteditable="false" role="button" tabindex="0" :aria-label="'编辑' + names[kind]"
    :title="'点击编辑' + names[kind]" @mousedown.prevent @click.stop="edit()"
    @keydown.enter.stop.prevent="edit()" @keydown.space.stop.prevent="edit()" @contextmenu.stop.prevent="edit($event)">
    <ElementBody :kind="kind" :data="node.attrs" :label="extension.options.findTarget(node.attrs.uid)?.captionLabel"/>
    <span v-if="!inline" class="edit-hint" aria-hidden="true"><Pencil/> 编辑</span>
  </NodeViewWrapper>
</template>

<style scoped>
.edit-element { cursor: pointer; position: relative; display: flow-root; border-radius: 4px; break-inside: avoid; }
.edit-element.inline { display: inline; padding: 0 .1em; text-indent: 0; }
.edit-element:is(:hover,:focus-visible,.selected) { background: #d7f2832e; outline: 1px solid #94ad45; }
.edit-hint { display: none; position: absolute; top: 3px; right: 4px; padding: 4px 6px; gap: 4px; align-items: center; border-radius: 4px; color: #314008; background: #dcf68b; font: 12px/1 system-ui; }
.edit-hint svg { height: 12px; width: 12px; }
.edit-element:is(:hover,:focus-visible,.selected) .edit-hint { display: flex; }
</style>
