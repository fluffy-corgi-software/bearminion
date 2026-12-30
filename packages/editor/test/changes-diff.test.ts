import { describe, expect, it } from 'vitest'
import { describePageDiff, describeSiteDiff, fieldName } from '../src/changes.js'

const section = (id: string, type: string, anchor: string, props: Record<string, unknown>) => ({ id, type, anchor, props })

describe('version diff', () => {
  it('names fields the way people say them', () => {
    expect(fieldName('props.primary.href')).toBe('main button link')
    expect(fieldName('props.items.1.cta.label')).toBe('item 2 › button text')
    expect(fieldName('props.heading')).toBe('heading')
    expect(fieldName('props.someNewThing')).toBe('some new thing')
    expect(fieldName('seo.title')).toBe('SEO title')
    expect(fieldName('links.4.href')).toBe('link 5')
    expect(fieldName('links.4.label')).toBe('link 5 › text')
  })

  it('describes a page: sections added and removed, then each changed value with its raw path', () => {
    const before = {
      title: 'Home',
      sections: [
        section('a', 'hero', 'intro', { primary: { href: '/#contact', label: 'Talk' } }),
        section('b', 'stats', 'stats', {}),
        section('c', 'pricing', 'pricing', {}),
      ],
    }
    const after = {
      title: 'Home',
      sections: [
        section('a', 'hero', 'intro', { primary: { href: 'mailto:hello@example.com', label: 'Talk' } }),
        section('d', 'steps', 'steps', {}),
      ],
    }
    const diff = describePageDiff(before, after, { hero: 'Hero', stats: 'Stats', pricing: 'Pricing', steps: 'Steps' })
    expect(diff.sectionsAdded).toEqual(['Steps'])
    expect(diff.sectionsRemoved).toEqual(['Stats', 'Pricing'])
    expect(diff.rows).toEqual([
      {
        label: 'Hero · main button link',
        path: '#intro › primary › href',
        kind: 'changed',
        is: 'link',
        before: '/#contact',
        after: 'mailto:hello@example.com',
      },
    ])
    expect(diff.summary).toBe('1 section added · 2 removed · 1 link changed')
  })

  it('has no row without a name for a page that was made or deleted', () => {
    const page = { title: 'About', seo: { title: 'About' }, sections: [section('a', 'hero', 'intro', {})] }
    for (const diff of [describePageDiff(page, null), describePageDiff(null, page)]) {
      expect(diff.rows.map((row) => row.label)).toEqual(['Title', 'SEO title'])
    }
    expect(describeSiteDiff({ name: 'Demo' }, null).rows).toHaveLength(1)
  })

  it('says "published" for a page without a status, and "on" for a switch nobody touched', () => {
    const page = { title: 'About', sections: [] }
    const row = { label: 'Status', path: 'status', kind: 'changed', is: 'field' }
    const drafted = describePageDiff(page, { ...page, status: 'draft' })
    expect(drafted.rows).toEqual([{ ...row, before: 'published', after: 'draft' }])
    expect(drafted.summary).toBe('1 field changed')
    expect(describePageDiff({ ...page, status: 'draft' }, page).rows).toEqual([{ ...row, before: 'draft', after: 'published' }])
    expect(describePageDiff({ ...page, fields: { draft: true } }, { ...page, fields: { draft: false } }).rows).toEqual([
      { ...row, path: 'fields › draft', before: 'draft', after: 'published' },
    ])
    // A page made as a draft was not published before, and neither is a deleted one after.
    expect(describePageDiff(null, { ...page, status: 'draft' }).rows).toContainEqual({ ...row, kind: 'added', after: 'draft' })
    expect(describePageDiff({ ...page, status: 'draft' }, null).rows).toContainEqual({ ...row, kind: 'removed', before: 'draft' })

    const site = (seo: object) => ({ seo: { titleTemplate: '%s', ...seo } })
    expect(describeSiteDiff(site({}), site({ robots: false })).rows).toEqual([
      { ...row, label: 'Site · search engines', path: 'seo › robots', before: 'on', after: 'off' },
    ])
    expect(describeSiteDiff(site({ sitemap: false }), site({})).rows).toEqual([
      { ...row, label: 'Site · sitemap', path: 'seo › sitemap', before: 'off', after: 'on' },
    ])
  })

  it('leaves a field alone that only shares the name of a setting', () => {
    const page = (fields: object) => ({ title: 'About', fields: { excerpt: 'Short', ...fields }, sections: [] })
    expect(describePageDiff(page({}), page({ draft: 'First words' })).rows).toEqual([
      { label: 'Fields › draft', path: 'fields › draft', kind: 'added', is: 'field', after: 'First words' },
    ])
    const offer = (props: object) => ({ sections: [section('a', 'offer', '', { heading: 'Offer', ...props })] })
    expect(describePageDiff(offer({}), offer({ status: 'draft' })).rows).toMatchObject([{ kind: 'added', after: 'draft' }])
  })

  it('labels page fields and site fields', () => {
    expect(describePageDiff({ title: 'A' }, { title: 'B' }).rows[0]).toMatchObject({ label: 'Title', path: 'title', is: 'field' })
    const site = describeSiteDiff({ header: { links: [{ label: 'Blog' }] } }, { header: { links: [{ label: 'News' }] } })
    expect(site.rows[0]).toMatchObject({ label: 'Header · link 1 › text', path: 'header › links › #1 › label' })
    expect(site.summary).toBe('1 field changed')
    expect(describeSiteDiff({}, {}).summary).toBe('')
  })
})
