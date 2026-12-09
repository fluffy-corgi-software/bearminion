/**
 * SEO title and description patterns: what a term's archive gets while the term does not set its own (Archive SEO in
 * Settings → SEO). `{title}` and `{description}` are the term's. A placeholder with nothing behind it becomes empty, and
 * the spaces and separators it leaves at the ends are trimmed.
 */

/** A pattern's text with its placeholders filled from `values`. Unknown placeholders and empty values become nothing. */
export function fillPattern(pattern: string, values: Readonly<Record<string, unknown>>): string {
  const filled = pattern.replace(/\{([A-Za-z_][\w.-]*)\}/g, (_match, key: string) => {
    const value = Object.hasOwn(values, key) ? values[key] : undefined
    return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : ''
  })
  // `{title} · {category}` with no category ends in ` · `: drop separators left at either end.
  return filled.replace(/^[\s·|:,–—-]+|[\s·|:,–—-]+$/gu, '').replace(/\s{2,}/g, ' ')
}

/** True when `text` names a placeholder: only then does it work as a pattern. */
export const isPattern = (text: unknown): text is string => typeof text === 'string' && /\{[A-Za-z_][\w.-]*\}/.test(text)
