import { describe, expect, it } from 'vitest'
import { fillPattern, isPattern } from '../src/seo-patterns.js'
import { archiveSeo } from '../src/terms-ui.js'

const seo = (title: string, description = '') => ({ title, description, noindex: false, nofollow: false })

describe('SEO patterns', () => {
  it('fill placeholders from the values, and trim what an empty one leaves', () => {
    expect(fillPattern('{title} · Blog', { title: 'Hello' })).toBe('Hello · Blog')
    expect(fillPattern('{title} · {author}', { title: 'Hello' })).toBe('Hello')
    expect(fillPattern('{author} – {title}', { title: 'Hello', author: 'Ola' })).toBe('Ola – Hello')
    expect(fillPattern('{count} posts', { count: 3 })).toBe('3 posts')
    expect(isPattern('{title} – articles')).toBe(true)
    expect(isPattern('Categories')).toBe(false)
  })

  it('give an archive the template’s patterns, which the term’s own SEO replaces', () => {
    const template = { ...seo('{title} – articles', '{description} Read every {title} article.'), ogImage: '/og.png' }
    expect(archiveSeo(template, { title: 'Culture', description: 'Plays and books.' })).toMatchObject({
      title: 'Culture – articles',
      description: 'Plays and books. Read every Culture article.',
      ogImage: '/og.png',
    })
    expect(archiveSeo(template, { title: 'Culture', seo: { title: 'All about culture', description: 'Own' } })).toMatchObject({
      title: 'All about culture',
      description: 'Own',
    })
    // A template title without a placeholder (one saved before patterns) is not used.
    expect(archiveSeo(seo('Categories archive'), { title: 'Culture' }).title).toBe('Culture')
  })
})
