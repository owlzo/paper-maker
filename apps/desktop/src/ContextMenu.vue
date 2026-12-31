<script lang="ts">
import type { Component } from 'vue'

export interface MenuItem {
  label: string
  icon?: Component
  run: () => void
  disabled?: boolean
  divider?: boolean
  danger?: boolean
  shortcut?: string
}
</script>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, shallowRef } from 'vue'

defineProps<{ label: string; light?: boolean }>()
const menu = ref<HTMLElement>()
const items = shallowRef<MenuItem[]>([])
let trigger: HTMLElement | null
let anchor: HTMLElement | undefined
let listeners: AbortController | undefined

function close() {
  listeners?.abort()
  anchor?.removeAttribute('data-menu-open')
  anchor = undefined
  if (menu.value?.matches(':popover-open')) menu.value.hidePopover()
  items.value = []
}
onBeforeUnmount(close)

function dismissOutside(event: Event) {
  if (!menu.value?.contains(event.target as Node)) close()
}
async function open(event: MouseEvent | KeyboardEvent, actions: MenuItem[]) {
  close()
  anchor = event.currentTarget as HTMLElement
  anchor.setAttribute('data-menu-open', '')
  trigger = (event.target as Element).closest('button') || anchor
  const rect = trigger.getBoundingClientRect()
  const pointer = event instanceof MouseEvent && event.type === 'contextmenu' && (event.clientX || event.clientY)
  items.value = actions
  await nextTick()
  const popup = menu.value
  if (!popup || items.value !== actions) return
  // An auto popover is dismissed by WebKit on the pointerup after a right click.
  popup.showPopover()
  const x = pointer ? event.clientX : rect.right - popup.offsetWidth
  const y = pointer ? event.clientY : rect.bottom + 3
  popup.style.left = Math.max(8, Math.min(x, innerWidth - popup.offsetWidth - 8)) + 'px'
  popup.style.top = Math.max(8, Math.min(y, innerHeight - popup.offsetHeight - 8)) + 'px'
  popup.scrollTop = 0
  popup.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true })
  listeners = new AbortController()
  const { signal } = listeners
  window.addEventListener('blur', close, { signal })
  window.addEventListener('resize', close, { signal })
  document.addEventListener('pointerdown', dismissOutside, { capture: true, signal })
  // Ignore queued scroll events and scrolling in the synchronized preview.
  document.addEventListener('scroll', event => {
    if (!anchor || !(event.target instanceof Node) || !event.target.contains(anchor)) return
    const moved = trigger?.getBoundingClientRect()
    if (!moved || rect.x !== moved.x || rect.y !== moved.y) close()
  }, { capture: true, signal })
  document.addEventListener('focusin', dismissOutside, { signal })
}
function keydown(event: KeyboardEvent) {
  if (event.key === 'Tab') { close(); return }
  if (event.key === 'Escape') {
    event.preventDefault()
    close()
    trigger?.focus({ preventScroll: true })
    return
  }
  const buttons = [...menu.value!.querySelectorAll<HTMLButtonElement>('button:enabled')]
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
  let next: number
  switch (event.key) {
    case 'Home': next = 0; break
    case 'End': next = buttons.length - 1; break
    case 'ArrowDown': next = (index + 1) % buttons.length; break
    case 'ArrowUp': next = (index + buttons.length - 1) % buttons.length; break
    default: return
  }
  event.preventDefault()
  buttons[next]?.focus()
}
defineExpose({ open, close })
</script>

<template>
  <Teleport to="body">
    <div ref="menu" class="context-menu" :class="{ light }" role="menu" :aria-label="label" popover="manual"
      @contextmenu.stop.prevent @keydown.stop="keydown">
      <template v-for="item in items" :key="item.label">
        <div v-if="item.divider" role="separator"></div>
        <button type="button" role="menuitem" tabindex="-1" :disabled="item.disabled" :class="{ danger: item.danger }"
          @click="close(); item.run()">
          <component v-if="item.icon" :is="item.icon" aria-hidden="true"/>
          {{ item.label }}<kbd v-if="item.shortcut" aria-hidden="true">{{ item.shortcut }}</kbd>
        </button>
      </template>
    </div>
  </Teleport>
</template>

<style scoped>
.context-menu{position:fixed;inset:auto;margin:0;padding:5px;width:max-content;min-width:min(190px,100vw - 16px);max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);overflow:auto;scrollbar-width:thin;border:1px solid #494d50;border-radius:9px;background:#232628;color:#e7e9ea;box-shadow:0 10px 30px #0007;font-size:14px}
button{display:flex;align-items:center;gap:10px;width:100%;padding:7px 10px;border-radius:5px;text-align:left;line-height:1.4}
button:hover:enabled,button:focus-visible{background:#393d40}
button.danger{color:#ff9991}
button :deep(svg){width:16px;height:16px;color:currentColor}
kbd{color:var(--dim);font:inherit;font-size:12px;margin-left:auto;padding-left:20px}
[role="separator"]{height:1px;background:#44484b;margin:4px 5px}
.context-menu.light{color-scheme:light;min-width:168px;background:#fff;color:#293749;border-color:#dfe4ea;box-shadow:0 4px 10px #13233f0b,0 12px 30px #13233f17;font-size:13px}
.light button:hover:enabled,.light button:focus-visible{background:#eef4ff;color:#194eab;outline-color:#76a5fa}
.light [role="separator"]{background:#e6e9ee}
</style>
