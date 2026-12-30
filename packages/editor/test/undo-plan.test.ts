import { describe, expect, it } from 'vitest'
import { excerpts, describePageDiff } from '../src/changes.js'
import { movedDocuments, undoChanges, undoFile, type UndoSource } from '../src/undo-plan.js'

type Doc = Record<string, unknown>
const labels = { hero: 'Hero', text: 'Text', faq: 'FAQ', gallery: 'Gallery' }
const seo = (title: string, extra: Doc = {}) => ({ title, description: '', noindex: false, nofollow: false, ...extra })
const section = (id: string, props: Doc = {}, extra: Doc = {}) => ({ id, type: id.split('-')[0] as string, tone: 'base', props, ...extra })
const page = (extra: Doc = {}): Doc => ({ slug: 'about', title: 'About', seo: seo('About'), sections: [section('hero')], ...extra })

const PATH = 'content/pages/about.json'
/** A page the commit took from `before` to `after`, and what it is now (as the commit left it, unless said). */
const source = (before: unknown, after: unknown, now: unknown = after, extra: Partial<UndoSource> = {}): UndoSource => ({
  shape: 'page',
  path: PATH,
  before,
  after,
  now,
  labels,
  ...extra,
})
const summary = (from: UndoSource) => undoChanges(from).map((change) => [change.id, change.state])
const undone = (from: UndoSource, ...ids: string[]) =>
  undoFile(from, new Set(ids.length > 0 ? ids : undoChanges(from).map((change) => change.id)))
const written = (from: UndoSource, ...ids: string[]) => undone(from, ...ids).write?.value as Doc

describe('undoing the fields of a page', () => {
  it('puts back what the newest commit changed', () => {
    const from = source(page({ title: 'A' }), page({ title: 'B' }))
    expect(undoChanges(from)).toEqual([
      { id: 'field/title', kind: 'field', label: 'Title', path: 'title', state: 'ready', now: 'B', after: 'A' },
    ])
    expect(undone(from)).toEqual({ write: { path: PATH, value: page({ title: 'A' }) } })
  })

  it('goes back to the value before the commit, and says what is newer than it', () => {
    const from = source(page({ title: 'A' }), page({ title: 'B' }), page({ title: 'C' }))
    expect(undoChanges(from)[0]).toMatchObject({ state: 'changed', now: 'C', after: 'A' })
    expect(written(from).title).toBe('A')
  })

  it('keeps every other field as it is now', () => {
    const before = page({ sections: [section('hero', { heading: 'Old' })] })
    const after = page({ sections: [section('hero', { heading: 'New' })] })
    const now = page({ seo: seo('Edited since'), sections: [section('hero', { heading: 'New', sub: 'Added since' })] })
    const from = source(before, after, now)
    expect(summary(from)).toEqual([['sections/hero/props.heading', 'ready']])
    expect(written(from)).toEqual(page({ seo: seo('Edited since'), sections: [section('hero', { heading: 'Old', sub: 'Added since' })] }))
  })

  it('undoes only what is picked', () => {
    const from = source(page({ title: 'A' }), page({ title: 'B', seo: seo('B') }))
    expect(summary(from)).toEqual([
      ['field/title', 'ready'],
      ['field/seo.title', 'ready'],
    ])
    expect(written(from, 'field/seo.title')).toEqual(page({ title: 'B', seo: seo('About') }))
    expect(undoFile(from, new Set())).toEqual({})
  })

  it('knows a value that is back already', () => {
    expect(summary(source(page({ title: 'A' }), page({ title: 'B' }), page({ title: 'A' })))).toEqual([['field/title', 'undone']])
  })

  it('takes away a field the commit added, with the object it came in', () => {
    const from = source(page(), page({ status: 'draft', terms: { tags: ['new'], categories: ['news'] } }))
    expect(summary(from).map(([id]) => id)).toEqual(['field/status', 'field/terms.tags', 'field/terms.categories'])
    expect(written(from)).toEqual(page())
    // The other taxonomy stays.
    expect(written(from, 'field/terms.tags')).toEqual(page({ status: 'draft', terms: { categories: ['news'] } }))
  })

  it('says "published" for a page whose file has no status, in both directions', () => {
    const row = { id: 'field/status', kind: 'field', label: 'Status', path: 'status' }
    const drafted = source(page(), page({ status: 'draft' }))
    expect(undoChanges(drafted)).toEqual([{ ...row, state: 'ready', now: 'draft', after: 'published', publishes: true }])
    expect(written(drafted)).toEqual(page())
    const published = source(page({ status: 'draft' }), page())
    expect(undoChanges(published)).toEqual([{ ...row, state: 'ready', now: 'published', after: 'draft' }])
    expect(written(published)).toEqual(page({ status: 'draft' }))
    // Published again since, whether the file says it or leaves it out.
    for (const now of [page(), page({ status: 'published' })]) {
      expect(undoChanges(source(page(), page({ status: 'draft' }), now))).toMatchObject([{ state: 'undone', now: 'published' }])
    }
    // A file that says so now, and did not before, says the same.
    expect(undoChanges(source(page(), page({ status: 'published' })))).toEqual([])
  })

  it('says the same for a type with a draft switch of its own', () => {
    const post = (draft?: boolean) => page({ fields: { excerpt: 'Short', ...(draft === undefined ? {} : { draft }) } })
    const row = { id: 'field/fields.draft', kind: 'field', label: 'Status', path: 'fields › draft', state: 'ready' }
    expect(undoChanges(source(post(false), post(true)))).toEqual([{ ...row, now: 'draft', after: 'published', publishes: true }])
    expect(undoChanges(source(post(true), post()))).toEqual([{ ...row, now: 'published', after: 'draft' }])
    expect(written(source(post(), post(true)))).toEqual(post())
    // A text that is only called so.
    const text = (draft: string) => page({ fields: { draft } })
    expect(undoChanges(source(text('One'), text('Two')))).toEqual([{ ...row, label: 'Fields › draft', now: 'Two', after: 'One' }])
  })

  it('says which change publishes the page: the one that takes its last draft mark', () => {
    const publishing = (from: UndoSource) => undoChanges(from).flatMap((change) => (change.publishes ? [change.id] : []))
    const post = (status: string | undefined, draft: boolean) => page({ ...(status ? { status } : {}), fields: { draft } })
    // Set to draft in one commit, by one mark or by both. With both, the undo of the second one is what publishes it.
    expect(publishing(source(page(), page({ status: 'draft', title: 'New' })))).toEqual(['field/status'])
    const both = source(post(undefined, false), post('draft', true))
    expect(publishing(both).sort()).toEqual(['field/fields.draft', 'field/status'])
    expect(written(both, 'field/status')).toEqual(post(undefined, true))
    // The other mark was there before the commit, or came after it: the page stays a draft.
    expect(publishing(source(post('draft', false), post('draft', true)))).toEqual([])
    expect(publishing(source(post(undefined, false), post(undefined, true), post('draft', true)))).toEqual([])
    // Nothing is published by what a published page gets back, or by a page that is gone.
    expect(publishing(source(page({ status: 'draft' }), page()))).toEqual([])
    expect(publishing(source(page(), page({ status: 'draft' }), page()))).toEqual([])
    expect(publishing(source(page(), page({ status: 'draft' }), null, { now: undefined }))).toEqual([])
  })

  it('says a page that is gone from its address cannot be changed', () => {
    const from = source(page({ title: 'A' }), page({ title: 'B' }), null, { now: undefined })
    expect(undoChanges(from)[0]).toMatchObject({ state: 'blocked', reason: 'It was deleted, or its address changed, since.' })
    expect(undone(from)).toEqual({})
  })
})

describe('what goes together', () => {
  const hero = (props: Doc) => page({ sections: [section('hero', props)] })
  const only = (before: Doc, after: Doc, now?: Doc) => {
    const from = source(hero(before), hero(after), hero(now ?? after))
    const changes = undoChanges(from)
    expect(changes).toHaveLength(1)
    return { change: changes[0]!, props: (written(from).sections as { props: Doc }[])[0]!.props }
  }

  it('an image, its alt text and its position', () => {
    const [old, next] = [
      { src: 'src/assets/uploads/a.png', alt: 'A' },
      { src: 'src/assets/uploads/b.png', alt: 'B', position: 'top' },
    ]
    const { change, props } = only({ image: old }, { image: next })
    expect(change).toMatchObject({ id: 'sections/hero/props.image', label: 'Hero · image', now: 'b.png (“B”)', after: 'a.png (“A”)' })
    expect(props).toEqual({ image: old })
    // The same picture, moved: the words say what differs.
    expect(only({ image: next }, { image: { ...next, position: 'center' } }).change).toMatchObject({
      now: 'position: center',
      after: 'position: top',
    })
  })

  it('a heading and its marks', () => {
    const old = { heading: 'Say it.', marks: [{ start: 4, end: 7, italic: true }] }
    const { change, props } = only(old, { heading: 'Say it in one line.' })
    expect(change).toMatchObject({ label: 'Hero · heading', now: 'Say it in one line.', after: 'Say it.' })
    expect(props).toEqual(old)
    expect(only(old, { heading: 'Say it.' }).change).toMatchObject({ now: 'Say it.', after: 'Say it. (with its earlier formatting)' })
    // Newer marks on the same text would be lost with it.
    const styled = { heading: 'New', marks: [{ start: 0, end: 3, weight: 'bold' }] }
    expect(only({ heading: 'Old' }, { heading: 'New' }, styled).change.state).toBe('changed')
  })

  it('a link and its label', () => {
    const { change, props } = only({ primary: { label: 'Go', href: '/a' } }, { primary: { label: 'Go now', href: '/b' } })
    expect(change).toMatchObject({ label: 'Hero · main button', now: 'Go now (/b)', after: 'Go (/a)' })
    expect(props).toEqual({ primary: { label: 'Go', href: '/a' } })
  })

  it('a list, whatever changed in it', () => {
    const items = [
      { title: 'One', text: '1' },
      { title: 'Two', text: '2' },
    ]
    const { change, props } = only({ items }, { items: [{ title: 'Zero', text: '0' }, ...items] })
    expect(change).toMatchObject({ id: 'sections/hero/props.items', now: '3 items: Zero, One, Two', after: '2 items: One, Two' })
    expect(props).toEqual({ items })
    const edited = only({ items }, { items: [items[0], { title: 'Two', text: 'two' }] }).change
    expect(edited).toMatchObject({ now: 'item 2 › text: two', after: 'item 2 › text: 2' })
    expect(only({ items }, { items: [items[0]] }, { items: [items[0], items[0]] }).change.state).toBe('changed')
  })

  it('structured data', () => {
    const from = source(page({ seo: seo('A', { jsonLd: { '@type': 'A', a: { b: 1 } } }) }), page({ seo: seo('A') }))
    expect(summary(from)).toEqual([['field/seo.jsonLd', 'ready']])
    expect((written(from).seo as Doc).jsonLd).toEqual({ '@type': 'A', a: { b: 1 } })
  })
})

describe('sections', () => {
  const ids = (document: Doc) => (document.sections as { id: string }[]).map((item) => item.id)
  const with_ = (...sections: object[]) => page({ sections })
  const [hero, text, faq, gallery] = [
    section('hero'),
    section('text', { heading: 'Words' }),
    section('faq', { heading: 'Questions' }),
    section('gallery'),
  ]

  it('takes away one the commit added, and says when it was edited since', () => {
    const from = source(with_(hero, faq), with_(hero, text, faq))
    expect(undoChanges(from)).toEqual([
      { id: 'sections/text', kind: 'section', label: 'Text section added', path: 'sections › text', state: 'ready', now: 'Text: Words' },
    ])
    expect(ids(written(from))).toEqual(['hero', 'faq'])
    expect(summary(source(with_(hero), with_(hero, text), with_(hero, { ...text, tone: 'dark' })))).toEqual([['sections/text', 'changed']])
    expect(summary(source(with_(hero), with_(hero, text), with_(hero)))).toEqual([['sections/text', 'undone']])
  })

  it('brings one back beside the sections it stood with', () => {
    const from = source(with_(hero, text, faq), with_(hero, faq), with_(gallery, faq, hero))
    expect(undoChanges(from)[0]).toMatchObject({ label: 'Text section removed', state: 'ready', after: 'Text: Words' })
    expect(ids(written(from))).toEqual(['gallery', 'faq', 'hero', 'text'])
    expect(ids(written(source(with_(text, faq), with_(faq), with_(gallery, faq))))).toEqual(['gallery', 'text', 'faq'])
    expect(ids(written(source(with_(text), with_(), with_(gallery))))).toEqual(['gallery', 'text'])
  })

  it('does not put it over a newer section that took its id without saying so', () => {
    const newer = section('text', { heading: 'Newer words' })
    expect(undoChanges(source(with_(hero, text), with_(hero), with_(hero, newer)))[0]).toMatchObject({
      state: 'changed',
      now: 'Text: Newer words',
      after: 'Text: Words',
    })
  })

  it('puts a section back in place of the other type that replaced it', () => {
    const other = { ...section('text'), type: 'faq' }
    const from = source(with_(hero, text), with_(hero, other))
    expect(undoChanges(from)[0]).toMatchObject({ label: 'Text section replaced with FAQ', state: 'ready' })
    expect(written(from)).toEqual(with_(hero, text))
  })

  it('puts the order back, and sections added since stay behind their neighbour', () => {
    const from = source(with_(hero, text, faq), with_(faq, hero, text), with_(faq, gallery, hero, text))
    expect(undoChanges(from)).toEqual([
      {
        id: 'sections',
        kind: 'order',
        label: 'Section order',
        state: 'ready',
        now: 'FAQ, Gallery, Hero, Text',
        after: 'Hero, Text, FAQ, Gallery',
      },
    ])
    expect(ids(written(from))).toEqual(['hero', 'text', 'faq', 'gallery'])
    expect(summary(source(with_(hero, text, faq), with_(faq, hero, text), with_(text, hero, faq)))).toEqual([['sections', 'changed']])
  })

  it('does not change the fields of a section that is gone', () => {
    const from = source(with_(hero, text), with_(hero, { ...text, tone: 'dark' }), with_(hero))
    expect(undoChanges(from)).toEqual([
      {
        id: 'sections/text/tone',
        kind: 'field',
        label: 'Text · colour',
        path: 'text › tone',
        state: 'blocked',
        reason: 'This section was deleted since.',
        after: 'base',
      },
    ])
    expect(written(from)).toEqual(with_(hero))
  })
})

describe('pages made, deleted and moved', () => {
  it('brings a deleted page back as it was', () => {
    const from = source(page(), undefined, undefined)
    expect(undoChanges(from)).toEqual([{ id: 'page', kind: 'page', label: 'Deleted', state: 'ready', after: 'About' }])
    expect(undone(from)).toEqual({ write: { path: PATH, value: page() } })
    expect(undoChanges(source(page(), undefined, page()))[0]?.state).toBe('undone')
    expect(undoChanges(source(page(), undefined, page({ title: 'Made again' })))[0]).toMatchObject({ state: 'changed', now: 'Made again' })
  })

  it('says that undoing a new page deletes it, and when it was edited since', () => {
    const from = source(undefined, page())
    expect(undoChanges(from)).toEqual([{ id: 'page', kind: 'page', label: 'Added', state: 'ready', now: 'About', deletes: true }])
    expect(undone(from)).toEqual({ remove: PATH })
    expect(undoChanges(source(undefined, page(), page({ title: 'Edited' })))[0]).toMatchObject({ state: 'changed', deletes: true })
    expect(undoChanges(source(undefined, page(), undefined, { now: undefined }))[0]?.state).toBe('undone')
  })

  const [OLD, NEW] = ['content/pages/about.json', 'content/pages/team.json']
  const moved = (now: Doc | undefined, nowFrom?: Doc) =>
    source(page(), page({ slug: 'team', title: 'Team' }), undefined, {
      path: NEW,
      from: OLD,
      now,
      nowFrom,
      address: (path) => path.replace('content/pages', '').replace('.json', ''),
    })

  it('moves a page back with what was written to it since, as one page', () => {
    const from = moved(page({ slug: 'team', title: 'Team', seo: seo('Since') }))
    expect(undoChanges(from).map(({ id, state, now, after }) => [id, state, now, after])).toEqual([
      ['address', 'ready', '/team', '/about'],
      ['field/title', 'ready', 'Team', 'About'],
    ])
    expect(undone(from, 'address')).toEqual({
      write: { path: OLD, value: page({ slug: 'about', title: 'Team', seo: seo('Since') }) },
      remove: NEW,
    })
    expect(undone(from, 'field/title')).toEqual({ write: { path: NEW, value: page({ slug: 'team', seo: seo('Since') }) } })
  })

  it('knows a page that moved back already, and changes it where it is', () => {
    const from = moved(undefined, page({ title: 'Team' }))
    expect(summary(from)).toEqual([
      ['address', 'undone'],
      ['field/title', 'ready'],
    ])
    expect(undone(from, 'field/title')).toEqual({ write: { path: OLD, value: page() } })
  })

  it('tells a move from a delete and an unrelated new page', () => {
    const file = (path: string, value: unknown) => ({ path, value })
    const other = page({
      slug: 'jobs',
      title: 'Jobs',
      seo: seo('We hire', { description: 'Now' }),
      sections: [section('text', { heading: 'Jobs' })],
    })
    expect(movedDocuments([file(OLD, page())], [file('content/pages/jobs.json', other), file(NEW, page({ slug: 'team' }))])).toEqual([
      [OLD, NEW],
    ])
    expect(movedDocuments([file(OLD, page())], [file('content/pages/jobs.json', other)])).toEqual([])
    expect(movedDocuments([file(OLD, page())], [file('content/de/pages/about.json', page())])).toEqual([])
  })
})

describe('other files', () => {
  it('site settings by area, and another language’s file goes when nothing is left in it', () => {
    const site = source({ name: 'A', header: { sticky: true } }, { name: 'B', header: { sticky: false } }, undefined, {
      shape: 'site',
      now: { name: 'B', nameMarks: [{ start: 0, end: 1 }], header: { sticky: false, tone: 'dark' } },
    })
    expect(undoChanges(site).map(({ label, state }) => [label, state])).toEqual([
      // The name got its marks since.
      ['Brand · name', 'changed'],
      ['Header · sticky', 'ready'],
    ])
    expect(written(site, 'field/header.sticky').header).toEqual({ sticky: true, tone: 'dark' })
    const overlay = source(undefined, { name: 'Demo (de)' }, undefined, { shape: 'overlay', now: { name: 'Demo (de)' } })
    expect(summary(overlay)).toEqual([['field/name', 'ready']])
    expect(undone(overlay)).toEqual({ remove: PATH })
  })

  it('search engines and the sitemap, on while the settings do not say', () => {
    const settings = (extra: Doc) => ({ name: 'Demo', seo: { titleTemplate: '%s', ...extra } })
    const off = source(settings({}), settings({ robots: false, sitemap: false }), undefined, {
      shape: 'site',
      now: settings({ robots: false, sitemap: false }),
    })
    const row = (key: string, name: string) => ({
      id: `field/seo.${key}`,
      kind: 'field',
      label: `Site · ${name}`,
      path: `seo › ${key}`,
      state: 'ready',
    })
    expect(undoChanges(off)).toEqual([
      { ...row('robots', 'search engines'), now: 'off', after: 'on' },
      { ...row('sitemap', 'sitemap'), now: 'off', after: 'on' },
    ])
    expect(written(off, 'field/seo.robots')).toEqual(settings({ sitemap: false }))
    const on = source(settings({ robots: false }), settings({}), undefined, { shape: 'site', now: settings({}) })
    expect(undoChanges(on)).toEqual([{ ...row('robots', 'search engines'), now: 'on', after: 'off' }])
    expect(written(on)).toEqual(settings({ robots: false }))
  })

  it('redirects one by one, whatever dates they carry', () => {
    const rows = (...list: [from: string, to: string, extra?: Doc][]) => ({
      redirects: list.map(([from, to, extra]) => ({ from, to, ...extra })),
    })
    const from = source(rows(['/a', '/x']), rows(['/a', '/y', { updatedAt: '2' }], ['/b', '/x']), undefined, {
      shape: 'redirects',
      now: rows(['/a', '/y', { updatedAt: '3' }], ['/b', '/x'], ['/c', '/x']),
    })
    expect(undoChanges(from)).toEqual([
      { id: '/a', kind: 'row', label: '/a', state: 'ready', now: 'goes to /y', after: 'goes to /x' },
      { id: '/b', kind: 'row', label: '/b', state: 'ready', now: 'goes to /x' },
    ])
    expect(written(from)).toEqual(rows(['/a', '/x'], ['/c', '/x']))
    const first = source(undefined, rows(['/a', '/x']), undefined, { shape: 'redirects', now: rows(['/a', '/x']) })
    expect(undone(first)).toEqual({ remove: PATH })
  })

  it('library alt texts by image', () => {
    const file = (images: Doc) => ({ kept: true, images })
    const from = source(file({ 'src/assets/a.png': { alt: 'Old' } }), file({ 'src/assets/a.png': { alt: 'New' } }), undefined, {
      shape: 'media',
      now: file({ 'src/assets/a.png': { alt: 'New' }, 'src/assets/b.png': { alt: 'B' } }),
    })
    expect(undoChanges(from)[0]).toMatchObject({ label: 'a.png', now: 'New', after: 'Old', state: 'ready' })
    expect(written(from)).toEqual(file({ 'src/assets/a.png': { alt: 'Old' }, 'src/assets/b.png': { alt: 'B' } }))
  })

  it('takes anything else whole, and only while nobody changed it', () => {
    const text = (before: string | undefined, after: string | undefined, now: string | undefined) =>
      source(before, after, undefined, { shape: 'file', now, path: 'src/content/a.md' })
    expect(undoChanges(text('a', 'b', 'b'))).toEqual([{ id: 'file', kind: 'file', label: 'Changed', state: 'ready' }])
    expect(undone(text('a', 'b', 'b'))).toEqual({ write: { path: 'src/content/a.md', value: 'a' } })
    expect(undoChanges(text('a', 'b', 'c'))[0]).toMatchObject({ state: 'blocked', reason: 'This file was changed since.' })
    expect(undoChanges(text(undefined, 'b', 'b'))[0]).toMatchObject({ label: 'Added', deletes: true })
    expect(undone(text(undefined, 'b', 'b'))).toEqual({ remove: 'src/content/a.md' })
    expect(undoChanges(text('a', undefined, undefined))[0]).toMatchObject({ label: 'Deleted', state: 'ready' })
  })
})

describe('long values', () => {
  const long = Array.from({ length: 90 }, (_, index) => `word${index}`).join(' ')

  it('are cut around the first difference', () => {
    const [before, after] = excerpts(`${long} the old end`, `${long} a new end`)
    expect(before).toMatch(/^…word\d+ .* the old end$/)
    expect(after).toMatch(/^…word\d+ .* a new end$/)
    expect(before.length).toBeLessThanOrEqual(280)
    const [start] = excerpts(`old ${long}`, `new ${long}`)
    expect(start).toMatch(/^old word0 .*…$/)
    expect(excerpts(long, '')[1]).toBe('empty')
  })

  it('show the part that differs in History too', () => {
    const row = describePageDiff({ title: `${long} old` }, { title: `${long} new` }).rows[0]
    expect(row?.before).toMatch(/ old$/)
    expect(row?.after).toMatch(/ new$/)
  })
})
