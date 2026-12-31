import { onBeforeUnmount, ref } from 'vue'

export function useChatCopy() {
  const feedback = ref('')
  let timer: number | undefined
  async function copyText(text?:string | null) {
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      feedback.value = '已复制'
    } catch {
      feedback.value = '请手动复制'
    }
    clearTimeout(timer)
    timer = window.setTimeout(() => { feedback.value = '' }, 1600)
  }
  onBeforeUnmount(() => clearTimeout(timer))
  return { feedback, copyText }
}
