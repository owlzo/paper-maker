import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { cpSync, existsSync } from 'node:fs'

for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  const path = 'node_modules/pdfjs-dist/' + folder
  if (existsSync(path)) cpSync(path, 'public/pdfjs/' + folder, { recursive: true })
}
export default defineConfig({
  plugins: [vue(), {
    // Both desktop WebViews support WOFF2. Avoid shipping two duplicate
    // legacy formats of each math font in every offline installation.
    name: 'katex-woff2',
    enforce: 'pre',
    transform(css, id) {
      if (!id.replaceAll('\\', '/').endsWith('/katex/dist/katex.css')) return
      return css.replace(/format\("woff2"\),[^;]+;/g, 'format("woff2");')
    },
  }],
  clearScreen: false,
  server: { host: '127.0.0.1', fs: {allow: ['.', '../../output/pdf/AI 论文']}, watch: { ignored: ['**/src-tauri/**'] } },
  build: {
    target: ['safari18', 'chrome130'], chunkSizeWarningLimit: 1250,
    // Keep the local CSL resources in a separate chunk loaded with the writing view.
    rolldownOptions: { output: { codeSplitting: {
      groups: [{ name: 'citation-styles', test: /[\\/]src[\\/]csl[\\/]/ }],
    } } },
  },
})
