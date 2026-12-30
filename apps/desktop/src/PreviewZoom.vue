<script setup lang="ts">
import { Minus, Plus } from 'lucide-vue-next'

const percent = defineModel<number>({ required: true })
</script>

<template>
  <div class="preview-zoom" role="group" aria-label="预览缩放">
    <span v-if="$slots.default"><slot/></span>
    <button type="button" title="缩小" :disabled="percent <= 50" @click="percent -= 10"><Minus /></button>
    <button type="button" class="reset" title="恢复默认大小" @click="percent = 100">{{ percent }}%</button>
    <button type="button" title="放大" :disabled="percent >= 200" @click="percent += 10"><Plus /></button>
  </div>
</template>

<style scoped>
.preview-zoom {
  position: absolute;
  bottom: 15px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  padding: 3px 5px;
  border: 1px solid #ffffff24;
  border-radius: 9px;
  background: #212426f5;
  box-shadow: 0 2px 10px #0003;
  font: 13px/1.2 system-ui, sans-serif;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  color: #f4f5f5;
}
.preview-zoom span { padding: 0 12px 0 9px; border-right: 1px solid #565959; margin-right: 5px; }
.preview-zoom button { display: grid; place-items: center; height: 30px; min-width: 30px; border-radius: 5px; }
.preview-zoom button.reset { width: 46px; }
.preview-zoom button:enabled:hover { background: #ffffff14; }
.preview-zoom svg { width: 16px; height: 16px; }
@container (width < 260px) {
  .preview-zoom { bottom: 8px; padding: 2px; font-size: 12px; }
  .preview-zoom span { padding: 0 6px; margin-right: 2px; }
  .preview-zoom button { min-width: 26px; height: 26px; }
  .preview-zoom button.reset { width: 38px; }
}
</style>
