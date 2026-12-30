import { describe, expect, it } from 'vitest'
import { describePageChanges, describeSiteChanges, fieldLabel, groupChanges } from '../src/changes.js'

const hero = (heading: string, extra: object = {}) => ({
  id: 'hero',
  type: 'hero',
  anchor: 'intro',
  props: { heading, ...extra },
})

describe('changes', () => {
  it('labels paths in words', () => {
    expect(fieldLabel('props.plans.1.cta.label')).toBe('plans › #2 › cta › label')
    expect(fieldLabel('seo.ogImage')).toBe('seo › og image')
  })

  it('reports nothing when nothing differs', () => {
    const page = { slug: 'index', title: 'Home', sections: [hero('Hi')] }
    expect(describePageChanges(page, structuredClone(page))).toEqual([])
  })

  it('describes page, section and structure changes', () => {
    const saved = { slug: 'index', title: 'Home', sections: [hero('Hi'), { id: 'faq', type: 'faq', props: {} }] }
    const draft = {
      slug: 'index',
      title: 'Start',
      sections: [{ id: 'faq', type: 'faq', props: {} }, hero('Hello', { sub: 'More' }), { id: 'cta', type: 'cta', props: {} }],
    }
    const entries = describePageChanges(saved, draft, { hero: 'Hero', cta: 'Call to action' })
    expect(entries).toContainEqual({ area: 'Page', field: 'title', kind: 'changed', before: 'Home', after: 'Start' })
    expect(entries).toContainEqual({ area: 'Hero · #intro', field: 'heading', kind: 'changed', before: 'Hi', after: 'Hello' })
    expect(entries).toContainEqual({ area: 'Hero · #intro', field: 'sub', kind: 'added', after: 'More' })
    expect(entries).toContainEqual({ area: 'Sections', field: 'Call to action added', kind: 'added' })
    expect(entries).toContainEqual({ area: 'Sections', field: 'Order changed', kind: 'changed' })
  })

  it('reports a removed section', () => {
    const saved = { slug: 'index', title: 'Home', sections: [hero('Hi')] }
    const draft = { slug: 'index', title: 'Home', sections: [] }
    expect(describePageChanges(saved, draft, { hero: 'Hero' })).toEqual([
      { area: 'Sections', field: 'Hero · #intro removed', kind: 'removed' },
    ])
  })

  it('says what a status or a switch means that the file leaves out', () => {
    const page = { slug: 'about', title: 'About', sections: [] }
    const status = (before: string, after: string) => [{ area: 'Page', field: 'status', kind: 'changed', before, after }]
    expect(describePageChanges(page, { ...page, status: 'draft' })).toEqual(status('published', 'draft'))
    expect(describePageChanges({ ...page, status: 'draft' }, page)).toEqual(status('draft', 'published'))
    // A content type's own draft switch is the same status, whether its file has it or not.
    const post = { ...page, fields: { excerpt: 'Short' } }
    const draft = (on: boolean) => ({ ...page, fields: { excerpt: 'Short', draft: on } })
    expect(describePageChanges(draft(false), draft(true))).toEqual(status('published', 'draft'))
    expect(describePageChanges(draft(true), post)).toEqual(status('draft', 'published'))
    // The same said in other words is no change.
    expect(describePageChanges(page, { ...page, status: 'published' })).toEqual([])
    expect(describePageChanges(post, draft(false))).toEqual([])

    const site = (seo: object) => ({ name: 'Demo', seo: { titleTemplate: '%s', ...seo } })
    const change = (field: string, before: string, after: string) => ({ area: 'Site', field, kind: 'changed', before, after })
    expect(describeSiteChanges(site({}), site({ robots: false, sitemap: false }))).toEqual([
      change('search engines', 'on', 'off'),
      change('sitemap', 'on', 'off'),
    ])
    expect(describeSiteChanges(site({ robots: false }), site({}))).toEqual([change('search engines', 'off', 'on')])
  })

  it('groups site changes by area and shortens long values', () => {
    const long = 'x'.repeat(200)
    const entries = describeSiteChanges(
      { name: 'A', header: { sticky: true } },
      { name: long, header: { sticky: false }, url: 'https://a.test' },
    )
    const groups = groupChanges(entries)
    expect(groups.map((group) => group.area)).toEqual(['Brand', 'Header', 'Site'])
    expect(groups[0]?.entries[0]?.after?.length).toBeLessThanOrEqual(48)
  })
})
