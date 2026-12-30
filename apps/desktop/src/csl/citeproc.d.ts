// Only the synchronous, plain-text portion of citeproc-js used by the editor.
declare module 'citeproc' {
  interface System {
    retrieveLocale(language: string): string
    retrieveItem(id: string): { id: string; type: string; title: string }
  }
  type Decoration = (state: unknown, text: string) => string
  class Engine {
    constructor(system: System, style: string, language: string)
    fun: { decorate: {
      '@font-style': { italic: Decoration }
      '@font-weight': { bold: Decoration }
      '@vertical-align': { sup: Decoration }
    } }
    setOutputFormat(format: 'text'): void
    updateItems(ids: string[]): void
    makeCitationCluster(items: { id: string }[]): string
    makeBibliography(): [{ entry_ids: string[][] }, string[]]
  }
  const CSL: { Engine: typeof Engine }
  export default CSL
}
