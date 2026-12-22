import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { footerVariants } from '../../templates/default/src/components/organisms/site-definition'

const footer = fs.readFileSync(path.resolve(import.meta.dirname, '../../templates/default/src/components/organisms/Footer.astro'), 'utf8')

describe('the footer', () => {
  it('draws the badge in every layout, since the Footer tab offers it for all of them', () => {
    const drawn = footerVariants.filter((variant) => {
      const start = footer.indexOf(`variant === '${variant}'`)
      const next = footerVariants.map((other) => footer.indexOf(`variant === '${other}'`)).filter((at) => at > start)
      return footer.slice(start, Math.min(...next, footer.length)).includes('data-field="footer.badge"')
    })
    expect(drawn).toEqual([...footerVariants])
  })
})
