<script setup lang="ts">
import { BookOpenText } from 'lucide-vue-next'
defineProps<{kind:'record'|'pdf'|'csv'}>()
</script>
<template>
  <BookOpenText v-if="kind==='record'" class="file-icon" />
  <svg v-else viewBox="0 0 23 25" class="file-icon" aria-hidden="true">
    <path d="M4 1.5h10l6 6v14a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-18a2 2 0 0 1 2-2Z M14 2v6h6" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round" fill="none"/>
    <text x="11.1" y="17.1" fill="currentColor" font-size="6.5" font-weight="650" font-family="Arial" text-anchor="middle">{{ kind.toUpperCase() }}</text>
  </svg>
</template>
