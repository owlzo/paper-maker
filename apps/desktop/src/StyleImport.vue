<script setup lang="ts">
import { ref } from 'vue'
import { Upload } from 'lucide-vue-next'
import { installStyle, type Style } from './citations'
const emit=defineEmits<{ installed:[id:Style]; error:[message:string] }>()
const picker=ref<HTMLInputElement>()
async function select() {
  const file=picker.value?.files?.[0]
  if (!file) return
  try { emit('installed',await installStyle(file)) }
  catch(e) {emit('error',e instanceof Error?e.message:'无法读取样式文件')}
  finally {picker.value!.value=''}
}
</script>
<template>
  <div class="style-import"><button type="button" @click="picker?.click()" title="从本机导入 Zotero CSL 样式"><Upload/>导入 .csl</button>
    <input ref="picker" type="file" hidden accept=".csl" @change="select">
  </div>
</template>
<style scoped>
.style-import{margin-left:auto}
.style-import button{display:flex;align-items:center;gap:6px;padding:5px 9px;border:1px solid #4d5254;background:#25292a;color:#d9dfdf;border-radius:5px;font-size:13px}
.style-import button:hover{background:#343a3b}
.style-import svg{height:14px;width:14px}
</style>
