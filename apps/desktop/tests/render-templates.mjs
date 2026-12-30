// Produce real editor output for the opt-in Rust / Tectonic integration test.
import { readFileSync } from 'node:fs'
import { hooks } from './raw.mjs'
const { exampleDraft, paperTex, source, templateIds } = await import('../src/paper.ts')
const { formatCitations } = await import('../src/citations.ts')
hooks.deregister()
const works = JSON.parse(readFileSync(new URL('../../../output/pdf/AI%20论文/papers.json', import.meta.url)))
const draft = exampleDraft(new Map(works.map(item => [item.id, item])))
const sources = works.map(source)
const result = templateIds.map(template => {
  const style = template === 'plain' ? 'nature' : template === 'review' ? 'apa' : 'ieee'
  return [template, paperTex({ ...draft, template, style }, sources, formatCitations(sources, style))]
})
process.stdout.write(JSON.stringify(result))
