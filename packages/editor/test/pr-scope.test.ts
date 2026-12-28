import { describe, expect, it } from 'vitest'
import { localizeScope } from '../src/locale-context.js'
import { branchFor, type PrScope, scopeKey } from '../src/pr-scope.js'

/*
 * Keys and branches of pull requests that may be open right now. A line that has to change here orphans them: the
 * editor stops finding the branch, and its next save opens a second pull request.
 */
const SCOPES: [PrScope, key: string, branch: string, inGerman: string][] = [
  [{ kind: 'page', slug: 'about' }, 'page:about', 'bearminion/page-about', 'bearminion/page/de/about'],
  [{ kind: 'page', slug: 'index' }, 'page:index', 'bearminion/page-index', 'bearminion/page/de/index'],
  [
    { kind: 'entry', type: 'blog', slug: 'opening-night' },
    'blog:opening-night',
    'bearminion/blog-opening-night',
    'bearminion/blog/de/opening-night',
  ],
  [{ kind: 'listing', type: 'blog' }, 'blog:_listing', 'bearminion/blog-listing', 'bearminion/blog/de/listing'],
  [{ kind: 'single', type: 'about' }, 'about', 'bearminion/about', 'bearminion/about-de'],
  [
    { kind: 'term', taxonomy: 'tags', slug: 'premiere' },
    'term:tags:premiere',
    'bearminion/term/tags/premiere',
    'bearminion/term/de/tags/premiere',
  ],
  [{ kind: 'archive', taxonomy: 'tags' }, 'archive:tags', 'bearminion/archive-tags', 'bearminion/archive/de/tags'],
  [
    { kind: 'collection', collection: 'blog-en', slug: 'x' },
    'collection:blog-en:x',
    'bearminion/collection/blog-en/x',
    'bearminion/collection/de/blog-en/x',
  ],
  [{ kind: 'site' }, 'site', 'bearminion/site', 'bearminion/site-de'],
  [{ kind: 'edits' }, 'edits', 'bearminion/edits', 'bearminion/edits-de'],
  [{ kind: 'translations' }, 'translations', 'bearminion/translations', 'bearminion/translations-de'],
  [{ kind: 'redirects' }, 'redirects', 'bearminion/redirects', 'bearminion/redirects-de'],
  [{ kind: 'media' }, 'media', 'bearminion/media', 'bearminion/media-de'],
  // Images are shared by every language.
  [{ kind: 'uploads' }, 'uploads', 'bearminion/uploads', 'bearminion/uploads'],
]

describe('pull-request scopes', () => {
  it.each(SCOPES)('%o keeps its key and its branches', (scope, key, branch, inGerman) => {
    expect(scopeKey(scope)).toBe(key)
    expect(branchFor(key)).toBe(branch)
    expect(branchFor(localizeScope(key, 'de'))).toBe(inGerman)
  })

  it('makes a branch name of any slug, and keeps the parts of a collection apart', () => {
    expect(branchFor(scopeKey({ kind: 'page', slug: 'a'.repeat(80) }))).toBe(`bearminion/page-${'a'.repeat(55)}`)
    expect(branchFor(':')).toBe('bearminion/edit')
    const branches = [
      { kind: 'collection', collection: 'blog', slug: 'en-x' },
      { kind: 'collection', collection: 'blog-en', slug: 'x' },
    ].map((scope) => branchFor(scopeKey(scope as PrScope)))
    expect(new Set(branches).size).toBe(2)
  })
})
