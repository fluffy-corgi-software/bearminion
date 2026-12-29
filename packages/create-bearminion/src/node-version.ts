/** The lowest version a `>=x.y.z` range allows. `engines.node` of this package is always written that way. */
export function minimumOf(range: string): string {
  const match = /^>=(\d+\.\d+\.\d+)$/.exec(range.trim())
  if (!match) throw new Error(`Expected engines.node as ">=x.y.z", got "${range}".`)
  return match[1] as string
}

export function isAtLeast(version: string, minimum: string): boolean {
  const have = version.split('.').map((part) => Number.parseInt(part, 10))
  const need = minimum.split('.').map(Number)
  for (const [index, wanted] of need.entries()) {
    const got = have[index] ?? 0
    if (got !== wanted) return got > wanted
  }
  return true
}

/**
 * What to print when this Node.js cannot build the site, or `null` when it can. StackBlitz's WebContainers come with a
 * Node.js nobody can change, and Astro has a lower minimum there, so Astro decides.
 */
export function unsupportedNode(versions: { node: string; webcontainer?: string | undefined }, range: string): string | null {
  const minimum = minimumOf(range)
  if (versions.webcontainer || isAtLeast(versions.node, minimum)) return null
  return `Grrr. Your Node.js is ${versions.node}. Astro refuses to build the site on anything older than ${minimum}.
Nothing was created. Get the current LTS from https://nodejs.org, then run this again.`
}
