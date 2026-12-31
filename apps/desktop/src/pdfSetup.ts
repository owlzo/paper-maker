import { shallowRef } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import type { Template } from './paper'

export interface ToolStatus {
  origin: 'missing' | 'system' | 'managed' | 'unsupported'
  downloadBytes: number
  version: string
}
export interface PdfProfile { template: Template; chinese: boolean }
type SetupPurpose = 'preview' | 'proof' | 'settings'
interface MissingTools { kind: 'pdf_setup'; status: ToolStatus; profile: PdfProfile }
export interface PdfSetupRequest {
  purpose: SetupPurpose
  status: ToolStatus
  profile: PdfProfile
  result: Promise<boolean>
  finish: (prepared: boolean) => void
}

export const pdfSetup = shallowRef<PdfSetupRequest>()
export const toolStatus = shallowRef<ToolStatus>()
export const preparingPdf = shallowRef(false)
export const readyProfile = shallowRef<PdfProfile>()

export function needsPdfSetup(e: unknown): e is MissingTools {
  return !!e && typeof e === 'object' && 'kind' in e && e.kind === 'pdf_setup'
}

export async function checkPdfTools() {
  const status = await invoke<ToolStatus>('pdf_tool_status')
  toolStatus.value = status
  if (status.origin === 'missing') readyProfile.value = undefined
  return status
}

// Both live preview and export may await the same dialog. Only an explicit
// click inside the dialog invokes the native download command.
export function askForPdfTools(status: ToolStatus, profile: PdfProfile, purpose: SetupPurpose) {
  if (pdfSetup.value) return pdfSetup.value.result
  toolStatus.value = status
  let finish!: (prepared: boolean) => void
  const result = new Promise<boolean>(resolve => { finish = resolve })
  pdfSetup.value = { status, profile, purpose, result, finish: ok => {
    pdfSetup.value = undefined
    preparingPdf.value = false
    finish(ok)
  } }
  return result
}

export class SetupDeferred extends Error {}
