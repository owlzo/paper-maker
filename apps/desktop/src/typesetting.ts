// The desktop compiler accepts only one job, even while switching papers.
// Share identical work and skip obsolete requests before they enter the compiler.
export function createTypesetter(render: (source: string) => Promise<Uint8Array>) {
  let active: { source: string; result: Promise<Uint8Array> } | undefined
  let latest: { source: string; bytes: Uint8Array } | undefined

  const typeset = async (source: string, current = () => true) => {
    while (current()) {
      if (source === latest?.source) return latest.bytes
      if (active) {
        if (active.source === source) return active.result
        await active.result.catch(() => {})
        continue
      }
      const result = render(source)
      active = { source, result }
      try {
        const bytes = await result
        latest = { source, bytes }
        return bytes
      } finally {
        active = undefined
      }
    }
  }

  // A PDF rejected by the viewer must not be returned on retry. A late
  // failure from an older document must not evict a newer proof.
  typeset.discard = (bytes: Uint8Array) => {
    if (latest?.bytes === bytes) latest = undefined
  }
  return typeset
}
