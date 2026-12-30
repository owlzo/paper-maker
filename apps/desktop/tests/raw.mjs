import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'

// Mirror Vite's ?raw imports for node:test without a separate test bundler.
export const hooks = registerHooks({
  load(url, context, next) {
    if (!url.endsWith('?raw')) return next(url, context)
    const text = readFileSync(new URL(url), 'utf8')
    return { shortCircuit: true, format: 'module', source: 'export default ' + JSON.stringify(text) }
  },
})
