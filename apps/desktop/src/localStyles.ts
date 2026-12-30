// Parse a local CSL file without fetching links, parent styles or locale files.
export interface LocalStyle { xml: string; title: string; sourceId: string; short: string }
const urlKey = (value: string) => value.trim().replace(/^https?:\/\//i,'').replace(/\/$/,'')
export function styleId(xml:string) {
  return urlKey(xml.match(/<id>\s*([^<>]+?)\s*<\/id>/)?.[1] || '')
}
export function parseStyle(raw:string, parents: string[]):LocalStyle {
  const xml = raw.replace(/^\uFEFF/,'').trim()
  if (!xml || xml.length > 256*1024) throw Error('请选择不超过 256 KB 的 CSL 样式文件。')
  if (/<!\s*(?:DOCTYPE|ENTITY)\b|<\?xml-stylesheet/i.test(xml)) throw Error('不支持引用外部资源或含实体声明的样式。')
  const doc = new DOMParser().parseFromString(xml,'application/xml')
  const root = doc.documentElement
  const csl = 'http://purl.org/net/xbiblio/csl'
  if (root.localName !== 'style' || root.namespaceURI !== csl || doc.querySelector('parsererror') ||
    !/^1\.0(?:\.\d+)?$/.test(root.getAttribute('version')||'')) throw Error('文件不是可用的 CSL 1.0 样式。')
  const title = root.querySelector('info > title')?.textContent?.trim()
  const sourceId = root.querySelector('info > id')?.textContent?.trim()
  if (!title || !sourceId || title.length>250 || sourceId.length>1024) throw Error('样式缺少有效的名称或 ID。')
  const short = root.querySelector('info > title-short')?.textContent?.trim() || title
  const locale = root.getAttribute('default-locale')?.trim()
  if (locale && !/^(?:en(?:-US|-GB)?|zh(?:-CN)?)$/i.test(locale)) throw Error('缺少 '+locale+' 语言包。当前内置 en-US、en-GB、zh-CN。')
  const parent = root.querySelector('info > link[rel="independent-parent"]')?.getAttribute('href')
  if (parent) {
    const found = parents.find(p=>styleId(p)===urlKey(parent))
    if (!found) throw Error('这是依赖样式，请先导入父样式 '+(parent.split('/').pop() || parent)+'。')
    const resolved = parseStyle(found,[])
    if (locale) {
      const base = new DOMParser().parseFromString(resolved.xml,'application/xml')
      base.documentElement.setAttribute('default-locale',locale)
      resolved.xml = new XMLSerializer().serializeToString(base)
    }
    return {title,short,sourceId,xml:resolved.xml}
  }
  if (root.getAttribute('class') !== 'in-text' || !root.querySelector('citation > layout') ||
    !root.querySelector('bibliography > layout')) throw Error('仅支持带正文引用和参考文献的文内样式，暂不支持脚注样式。')
  // Reject cyclic/expanding macros before initializing the synchronous CSL processor.
  const macros = new Map<string,Element>()
  const nodes = Array.from(root.getElementsByTagName('*'))
  if (nodes.length > 6000) throw Error('样式过于复杂。')
  for (const node of nodes) {
    if (node.namespaceURI !== csl) throw Error('样式包含暂不支持的扩展。')
    if (node.localName === 'macro') {
      const key=node.getAttribute('name')
      if (!key || macros.has(key)) throw Error('样式中有重名或缺少名称的宏。')
      macros.set(key,node)
    }
  }
  let remaining=50000
  function inspect(node:Element,depth:number) {
    if (depth>48 || --remaining<0) throw Error('样式的嵌套过深，或存在循环引用。')
    if (node.hasAttribute('macro')) {
      const macro=macros.get(node.getAttribute('macro')!)
      if (!macro) throw Error('样式缺少所引用的宏。')
      inspect(macro,depth+1)
    }
    for (const child of node.children) inspect(child,depth+1)
  }
  inspect(root,0)
  return {xml,title,sourceId,short}
}
