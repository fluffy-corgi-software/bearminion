import { describe, expect, it } from 'vitest'
import type { TaxonomyInfo, TermInfo } from '../src/api-types.js'
import { NEW_TERM, baseView, listingView, parseView, taxonomyOf, taxonomyView, termOf } from '../src/shell.js'
import {
  archiveAt,
  foldText,
  namesTerm,
  parentChoices,
  searchTerms,
  termArchivePath,
  termDeletePlan,
  termLabel,
  termTree,
  unknownTerms,
  usageLabel,
  withTerms,
} from '../src/terms-ui.js'
import { navGroups } from '../src/ui/shell/nav-items.js'

const terms: TermInfo[] = [
  { slug: 'theatre', title: 'Theatre', parent: 'culture' },
  { slug: 'culture', title: 'Culture' },
  { slug: 'opera', title: 'Opera', parent: 'music' },
  { slug: 'music', title: 'Music', parent: 'culture' },
  { slug: 'news', title: 'News' },
]

describe('termTree', () => {
  it('puts each parent before its children, siblings by title', () => {
    expect(termTree(terms)).toEqual([
      { slug: 'culture', title: 'Culture', depth: 0 },
      { slug: 'music', title: 'Music', depth: 1 },
      { slug: 'opera', title: 'Opera', depth: 2 },
      { slug: 'theatre', title: 'Theatre', depth: 1 },
      { slug: 'news', title: 'News', depth: 0 },
    ])
  })

  it('lists a term with a missing parent, and terms in a loop, at the top level', () => {
    const odd: TermInfo[] = [
      { slug: 'orphan', title: 'Orphan', parent: 'gone' },
      { slug: 'a', title: 'A', parent: 'b' },
      { slug: 'b', title: 'B', parent: 'a' },
    ]
    expect(termTree(odd).map((option) => [option.slug, option.depth])).toEqual([
      ['orphan', 0],
      ['a', 0],
      ['b', 0],
    ])
  })
})

describe('parentChoices', () => {
  it('leaves out the term itself, every term below it, and parents that would go past three levels', () => {
    // culture > music > opera is already three levels: culture can go nowhere.
    expect(parentChoices(terms, 'culture').map((term) => term.slug)).toEqual([])
    expect(parentChoices(terms, 'music').map((term) => term.slug)).toEqual(['culture', 'news'])
    expect(parentChoices(terms, 'theatre').map((term) => term.slug)).toEqual(['culture', 'music', 'news'])
    expect(parentChoices(terms, null).map((term) => term.slug)).toEqual(['theatre', 'culture', 'music', 'news'])
  })
})

describe('withTerms', () => {
  it('sets a taxonomy and keeps the others', () => {
    expect(withTerms({ tags: ['a'] }, 'categories', ['x'])).toEqual({ tags: ['a'], categories: ['x'] })
  })

  it('removes an emptied taxonomy, and terms altogether when none is left', () => {
    expect(withTerms({ tags: ['a'], categories: ['x'] }, 'tags', [])).toEqual({ categories: ['x'] })
    expect(withTerms({ tags: ['a'] }, 'tags', [])).toBeUndefined()
    expect(withTerms(undefined, 'tags', [])).toBeUndefined()
  })
})

describe('labels', () => {
  it('names slugs that are no terms, and how often a term is used', () => {
    expect(unknownTerms(['news', 'gone'], terms)).toEqual(['gone'])
    expect([usageLabel(0), usageLabel(1), usageLabel(4)]).toEqual(['Not used', 'Used by 1 entry', 'Used by 4 entries'])
  })
})

describe('taxonomy views', () => {
  it('round-trip through the stored view', () => {
    expect(taxonomyView('tags')).toBe('taxonomy:tags')
    expect(taxonomyOf(taxonomyView('tags'))).toBe('tags')
    expect(taxonomyOf(listingView('blog'))).toBeNull()
    expect(parseView('taxonomy:tags')).toBe('taxonomy:tags')
    expect(parseView('taxonomy:../x')).toBe('canvas')
  })

  it('open a term’s screen, which belongs to its taxonomy in the navigation', () => {
    const view = taxonomyView('categories', 'theatre')
    expect(view).toBe('taxonomy:categories/theatre')
    expect(taxonomyOf(view)).toBe('categories')
    expect(termOf(view)).toBe('theatre')
    expect(termOf(taxonomyView('categories'))).toBeNull()
    expect(baseView(view)).toBe('taxonomy:categories')
    expect(parseView(view)).toBe(view)
    expect(parseView(taxonomyView('categories', NEW_TERM))).toBe('taxonomy:categories/+')
    expect(parseView('taxonomy:categories/../x')).toBe('canvas')
  })

  it('get a navigation group after Content, with the number of terms', () => {
    const taxonomies: TaxonomyInfo[] = [{ id: 'tags', label: 'Tags', hierarchical: false, types: [] }]
    const groups = navGroups([], [], true, taxonomies, { tags: [{}, {}] })
    expect(groups.map((group) => group.label)).toEqual(['Content', 'Taxonomies', 'Layout', 'Settings', 'Developer'])
    expect(groups[1]?.items).toEqual([{ view: 'taxonomy:tags', label: 'Tags', icon: 'tag', count: 2 }])
    expect(navGroups([], [], true).map((group) => group.label)).not.toContain('Taxonomies')
  })
})

describe('archiveAt', () => {
  const types = [
    {
      id: 'blog',
      kind: 'multi',
      label: 'Blog',
      listing: { slug: 'blog', perPage: 10, path: '/blog' },
      taxonomies: [{ taxonomy: 'categories', required: false, multiple: false, archive: 'category', noindex: false }],
    },
  ] as unknown as Parameters<typeof archiveAt>[0]

  it('finds the term of an archive address, in any language and page', () => {
    expect(archiveAt(types, '/blog/category/theatre')).toEqual({ type: 'blog', taxonomy: 'categories', term: 'theatre' })
    expect(archiveAt(types, '/blog/category/culture/theatre/page/2')).toEqual({ type: 'blog', taxonomy: 'categories', term: 'theatre' })
    expect(archiveAt(types, '/de/blog/category/theater/page/2')).toEqual({ type: 'blog', taxonomy: 'categories', term: 'theater' })
    expect(archiveAt(types, '/blog/tag/x')).toBeNull()
    expect(archiveAt(types, '/blog/first-post')).toBeNull()
  })

  it('reads another language’s archive at the segments it translates', () => {
    const translated = [
      {
        ...(types[0] as object),
        locales: { pl: { path: '/pl/wpisy/{slug}', listing: { slug: 'wpisy', path: '/pl/wpisy' }, archives: { categories: 'kategoria' } } },
      },
    ] as unknown as Parameters<typeof archiveAt>[0]
    expect(archiveAt(translated, '/pl/wpisy/kategoria/teatr/page/2')).toEqual({ type: 'blog', taxonomy: 'categories', term: 'teatr' })
    expect(archiveAt(translated, '/pl/blog/category/teatr')).toBeNull()
    expect(archiveAt(translated, '/de/blog/category/theater')).toEqual({ type: 'blog', taxonomy: 'categories', term: 'theater' })
  })

  it('builds the archive address of a term from its parents, with the parent being edited', () => {
    expect(termArchivePath(types, 'categories', terms, 'opera', 'music')).toBe('/blog/category/culture/music/opera')
    expect(termArchivePath(types, 'categories', terms, 'news')).toBe('/blog/category/news')
    expect(termArchivePath(types, 'tags', terms, 'news')).toBeNull()
  })
})

describe('the term pickers', () => {
  it('name a term by its path', () => {
    expect(termLabel(terms, 'opera')).toBe('Culture › Music › Opera')
    expect(termLabel(terms, 'news')).toBe('News')
    expect(termLabel(terms, 'gone')).toBe('gone')
  })

  it('find terms whatever the case and accents, by path or key, in tree order', () => {
    expect(foldText('  Łódź Teatr ')).toBe('lodz teatr')
    expect(searchTerms(terms, 'mus').map((option) => option.slug)).toEqual(['music', 'opera'])
    expect(searchTerms(terms, 'CULTURE').map((option) => option.label)).toEqual([
      'Culture',
      'Culture › Music',
      'Culture › Music › Opera',
      'Culture › Theatre',
    ])
    expect(searchTerms(terms, '')).toHaveLength(5)
    const polish: TermInfo[] = [{ slug: 'lodz', title: 'Łódź' }]
    expect(searchTerms(polish, 'lodz').map((option) => option.slug)).toEqual(['lodz'])
  })

  it('offer to add a term only when no term has that name', () => {
    expect(namesTerm(terms, 'news')).toBe(true)
    expect(namesTerm(terms, ' NEWS ')).toBe(true)
    expect(namesTerm(terms, 'Newsletter')).toBe(false)
  })
})

describe('termDeletePlan', () => {
  const terms = [
    { slug: 'culture', title: 'Culture', used: 0 },
    { slug: 'theatre', title: 'Theatre', parent: 'culture', used: 0 },
    { slug: 'opera', title: 'Opera', parent: 'theatre', used: 0 },
    { slug: 'music', title: 'Music', used: 2 },
    { slug: 'jazz', title: 'Jazz', used: 0 },
  ]
  const plan = (...slugs: string[]) => {
    const result = termDeletePlan(terms, new Set(slugs))
    return { delete: result.delete.map((term) => term.slug), keep: result.keep.map(({ term, reason }) => `${term.slug}: ${reason}`) }
  }

  it('deletes a branch from its deepest term up', () => {
    expect(plan('culture', 'theatre', 'opera')).toEqual({ delete: ['opera', 'theatre', 'culture'], keep: [] })
  })

  it('keeps a term entries use, and a parent with a term under it that stays', () => {
    expect(plan('music', 'jazz', 'culture', 'theatre')).toEqual({
      delete: ['jazz'],
      keep: ['theatre: Opera under it', 'culture: Theatre under it', 'music: used by 2 entries'],
    })
  })
})
