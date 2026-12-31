import { computed, shallowRef } from 'vue'
import { invoke, isTauri } from '@tauri-apps/api/core'
import {
  defaults, preferenceKey, preferencesFrom, readPreferences,
  type MinerUProvider, type Preferences,
} from './preferences.ts'

function initial() {
  try { return readPreferences(window.localStorage) } catch { return { ...defaults } }
}

export const preferences = shallowRef(initial())
export const modelRevision = shallowRef(0)
// Keep temporary keys separate from the serializable preferences and any Pinia state.
const temporary = shallowRef<{ base: string; key: string }>()
const temporaryMinerU = shallowRef<{ base: string; provider: MinerUProvider; key: string }>()

export function chatOptions(prefs: Preferences, newKey = '') {
  const { base, model, auth } = prefs
  if (!isTauri() || !base || !model) return null
  const key = newKey.trim() || (auth === 'session' && temporary.value?.base === base ? temporary.value.key : '')
  if (auth === 'session' && !key) return null
  return { base, model, key, useStoredKey: auth === 'system' && !key }
}
export const activeModel = computed(() => chatOptions(preferences.value))

export function mineruOptions(prefs: Preferences, newKey = '') {
  const {
    mineruProvider: provider, mineruBase: base, mineruModel: modelVersion, mineruAuth: auth,
    mineruLanguage: language, mineruFormula: enableFormula, mineruTable: enableTable, mineruOcr: isOcr,
  } = prefs
  if (!isTauri() || !base) return null
  const key = newKey.trim() ||
    (auth === 'session' && temporaryMinerU.value?.base === base && temporaryMinerU.value.provider === provider
      ? temporaryMinerU.value.key : '')
  if (auth === 'session' && !key) return null
  if (provider === 'cloud' && auth === 'none' && !key) return null
  return {
    provider, base, modelVersion, key, useStoredKey: auth === 'system' && !key,
    language, enableFormula, enableTable, isOcr,
  }
}
export const activeMinerU = computed(() => mineruOptions(preferences.value))

const storageError = '设置保存失败，请检查本地存储空间和权限。'
function persist(next: Preferences) {
  try { localStorage.setItem(preferenceKey, JSON.stringify(next)) }
  catch { throw new Error(storageError) }
}

// Remembered keys are written, read and removed by Rust. Never return them to the webview.
export async function savePreferences(draft: Preferences, key: string, mineruKey = '') {
  const before = preferences.value
  const next = preferencesFrom(draft)
  if (next.auth === 'system' && !key && (before.auth !== 'system' || next.base !== before.base)) {
    if (before.auth !== 'session' || temporary.value?.base !== next.base) throw new Error('请重新填写 API 密钥。')
    key = temporary.value.key
  }
  if (next.mineruAuth === 'system' && !mineruKey &&
    (before.mineruAuth !== 'system' || next.mineruBase !== before.mineruBase || next.mineruProvider !== before.mineruProvider)) {
    if (before.mineruAuth !== 'session' || temporaryMinerU.value?.base !== next.mineruBase ||
      temporaryMinerU.value?.provider !== next.mineruProvider) throw new Error('请重新填写 MinerU API Token。')
    mineruKey = temporaryMinerU.value.key
  }
  const remember = next.auth === 'system' && !!key
  const remove = before.auth === 'system' && next.auth !== 'system'
  const rememberMinerU = next.mineruAuth === 'system' && !!mineruKey
  const removeMinerU = before.mineruAuth === 'system' &&
    (next.mineruAuth !== 'system' || !next.mineruBase)

  persist(next)
  let updatedChatKey = false
  if (remember || remove) {
    try {
      if (!isTauri()) throw new Error()
      await invoke('save_model_key', { base: remember ? next.base : before.base, key: remember ? key : null })
      updatedChatKey = true
    } catch (e) {
      persist(before)
      throw new Error(typeof e === 'string' ? e : '无法更新系统凭据，请检查权限或仅在本次运行中使用密钥。')
    }
  }
  if (rememberMinerU || removeMinerU) {
    try {
      if (!isTauri()) throw new Error()
      await invoke('save_mineru_key', {
        base: rememberMinerU ? next.mineruBase : before.mineruBase,
        provider: rememberMinerU ? next.mineruProvider : before.mineruProvider,
        key: rememberMinerU ? mineruKey : null,
      })
    } catch (e) {
      if (updatedChatKey) {
        // Best-effort rollback of AI key only if we just changed it and before had none.
        if (remember && before.auth !== 'system') {
          await invoke('save_model_key', { base: next.base, key: null }).catch(() => {})
        }
      }
      persist(before)
      throw new Error(typeof e === 'string' ? e : '无法更新 MinerU 系统凭据，请检查权限或仅在本次运行中使用密钥。')
    }
  }
  if (next.auth !== 'session') temporary.value = undefined
  else if (key) temporary.value = { base: next.base, key }
  if (next.mineruAuth !== 'session') temporaryMinerU.value = undefined
  else if (mineruKey) temporaryMinerU.value = { base: next.mineruBase, provider: next.mineruProvider, key: mineruKey }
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
