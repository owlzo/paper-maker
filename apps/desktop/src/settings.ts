import { computed, shallowRef } from 'vue'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { defaults, preferenceKey, preferencesFrom, readPreferences, type Preferences } from './preferences.ts'

function initial() {
  try { return readPreferences(window.localStorage) } catch { return { ...defaults } }
}

export const preferences = shallowRef(initial())
export const modelRevision = shallowRef(0)
// Keep temporary keys separate from the serializable preferences and any Pinia state.
const temporary = shallowRef<{ base: string; key: string }>()
export function chatOptions(prefs: Preferences, newKey = '') {
  const { base, model, auth } = prefs
  if (!isTauri() || !base || !model) return null
  const key = newKey.trim() || (auth === 'session' && temporary.value?.base === base ? temporary.value.key : '')
  if (auth === 'session' && !key) return null
  return { base, model, key, useStoredKey: auth === 'system' && !key }
}
export const activeModel = computed(() => chatOptions(preferences.value))

const storageError = '设置保存失败，请检查本地存储空间和权限。'
function persist(next: Preferences) {
  try { localStorage.setItem(preferenceKey, JSON.stringify(next)) }
  catch { throw new Error(storageError) }
}

// A remembered key is written, read and removed by Rust. Never return it to the webview.
export async function savePreferences(draft: Preferences, key: string) {
  const before = preferences.value
  const next = preferencesFrom(draft)
  if (next.auth === 'system' && !key && (before.auth !== 'system' || next.base !== before.base)) {
    if (before.auth !== 'session' || temporary.value?.base !== next.base) throw new Error('请重新填写 API 密钥。')
    key = temporary.value.key
  }
  const remember = next.auth === 'system' && !!key
  const remove = before.auth === 'system' && next.auth !== 'system'
  persist(next)
  if (remember || remove) {
    try {
      if (!isTauri()) throw new Error()
      await invoke('save_model_key', { base: remember ? next.base : before.base, key: remember ? key : null })
    } catch (e) {
      persist(before)
      throw new Error(typeof e === 'string' ? e : '无法更新系统凭据，请检查权限或仅在本次运行中使用密钥。')
    }
  }
  if (next.auth !== 'session') temporary.value = undefined
  else if (key) temporary.value = { base: next.base, key }
  if (key || before.base !== next.base || before.auth !== next.auth || before.model !== next.model) modelRevision.value++
  preferences.value = next
}

// The writing toolbar and settings dialog operate on the same values.
export function previewSetting(name: 'preview' | 'follow' | 'pdfPreview') {
  return computed({
    get: () => preferences.value[name],
    set: (value: boolean) => {
      const next = { ...preferences.value, [name]: value }
      try { persist(next) } catch { /* Keep the toolbar usable when storage is full. */ }
      preferences.value = next
    },
  })
}
