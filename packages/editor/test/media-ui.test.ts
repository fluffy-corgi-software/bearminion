import { describe, expect, it } from 'vitest'
import type { UploadedImage } from '../src/api-types.js'
import {
  batchesTo,
  fileTypeOf,
  fillableUses,
  filterImages,
  keptImagesLine,
  libraryTexts,
  mediaDeletePlan,
  mediaUsages,
  readMediaLayout,
  readMediaPlace,
  textsChanged,
  undescribedUses,
  writeMediaLayout,
  writeMediaPlace,
} from '../src/media-ui.js'

const image = (name: string, usages: string[] = []): UploadedImage => ({
  filename: `${name}.png`,
  path: `src/assets/uploads/${name}.png`,
  usages,
})
const nothing = { page: null, site: null }

describe('the Media view', () => {
  it('is a grid until someone chooses, and the choice is kept in the browser', () => {
    const kept = new Map<string, string>()
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }
    expect(readMediaLayout(storage)).toBe('grid')
    writeMediaLayout(storage, 'list')
    expect(kept.get('bearminion:media-view')).toBe('list')
    expect(readMediaLayout(storage)).toBe('list')
  })

  it('is a grid where storage is blocked or holds something else', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('full')
      },
    }
    expect(readMediaLayout(blocked)).toBe('grid')
    expect(() => writeMediaLayout(blocked, 'list')).not.toThrow()
    expect(readMediaLayout(null)).toBe('grid')
    expect(readMediaLayout({ getItem: () => 'rows' })).toBe('grid')
  })
})

describe('searching the library', () => {
  const library = [
    { ...image('biuro-1a2b3c4d'), alt: 'Our office', alts: { en: 'Our office', pl: 'Nasze biuro w Łodzi' } },
    { ...image('team-photo-5e6f7a8b'), alt: 'Five people at a table' },
    image('table-9c0d1e2f'),
  ]
  const found = (query: string, open?: string) => filterImages(library, query, open).map((item) => item.filename.split('-')[0])

  it('looks in the file name and in the alt text of every language, accents and case aside', () => {
    expect(found('')).toEqual(['biuro', 'team', 'table'])
    expect(found('  ')).toEqual(['biuro', 'team', 'table'])
    expect(found('OFFICE')).toEqual(['biuro'])
    expect(found('lodzi')).toEqual(['biuro'])
    expect(found('Łodzi')).toEqual(['biuro'])
    expect(found('.png')).toHaveLength(3)
    expect(found('sunset')).toEqual([])
  })

  it('finds an image that has every word, wherever each is', () => {
    expect(found('table')).toEqual(['team', 'table'])
    expect(found('photo people')).toEqual(['team'])
    expect(found('photo office')).toEqual([])
    // A file name has hyphens where a person types spaces.
    expect(found('team photo')).toEqual(['team'])
  })

  it('keeps the image whose window is open, in its place', () => {
    expect(found('table', library[0]?.path)).toEqual(['biuro', 'team', 'table'])
    expect(found('sunset', library[1]?.path)).toEqual(['team'])
  })

  it('comes back after a reload, with the window that was open, and is forgotten when it is empty', () => {
    const kept = new Map<string, string>()
    const storage = {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
      removeItem: (key: string) => void kept.delete(key),
    }
    writeMediaPlace(storage, 'search', 'office')
    writeMediaPlace(storage, 'open', library[0]?.path ?? null)
    expect([readMediaPlace(storage, 'search'), readMediaPlace(storage, 'open')]).toEqual(['office', library[0]?.path])
    writeMediaPlace(storage, 'search', '')
    writeMediaPlace(storage, 'open', null)
    expect(kept.size).toBe(0)
    expect(readMediaPlace(null, 'search')).toBeNull()
  })
})

describe('where an image is used', () => {
  const labels = { hero: 'Hero' }
  const draft = (src: string) => ({ page: { title: 'Home', sections: [{ type: 'hero', props: { image: { src } } }] }, site: null })

  it('adds what only the unsaved draft uses, once', () => {
    const photo = image('photo')
    expect(mediaUsages(photo, draft(photo.path), labels)).toEqual(['Home page › Hero (not saved yet)'])
    const saved = image('photo', ['Home page › Hero'])
    expect(mediaUsages(saved, draft(photo.path), labels)).toEqual(['Home page › Hero'])
    // The server names the language of the open page, the draft does not know it.
    const german = image('photo', ['Home page › Hero (de)'])
    expect(mediaUsages(german, draft(photo.path), labels)).toEqual(['Home page › Hero (de)'])
    expect(mediaUsages(photo, nothing, labels)).toEqual([])
  })
})

describe('deleting the selected images', () => {
  const images = [image('a'), image('b', ['Home page › Hero']), image('c'), image('d')]
  const plan = (...names: string[]) =>
    mediaDeletePlan(images, new Set(names.map((name) => image(name).path)), (item) => mediaUsages(item, nothing, {}))

  it('takes the unused ones and keeps the used, saying which', () => {
    const chosen = plan('a', 'b', 'c')
    expect(chosen.delete.map((item) => item.filename)).toEqual(['a.png', 'c.png'])
    expect(chosen.keep).toEqual([{ image: images[1], usages: ['Home page › Hero'] }])
    expect(keptImagesLine(chosen)).toBe('1 is used and stays: b.png.')
    expect(keptImagesLine(plan('a'))).toBe('')
  })

  it('ignores a ticked image that is gone', () => {
    expect(plan('a', 'gone').delete.map((item) => item.filename)).toEqual(['a.png'])
  })
})

describe('the window of one image', () => {
  const uses = [
    { where: 'Home', locale: 'en', alt: '' },
    { where: 'About', locale: 'en', alt: 'Our mascot' },
    { where: 'Team', locale: 'en', alt: 'A bear' },
    { where: 'Start', locale: 'de', alt: 'Image' },
    { where: 'Home, social preview', locale: 'en' },
  ]
  const bear: UploadedImage = { filename: 'bear.png', path: 'src/assets/uploads/bear.png', alt: 'A bear', alts: { en: 'A bear' }, uses }
  const where = (texts: Record<string, string>) =>
    fillableUses(uses, libraryTexts(bear, ['en', 'de']), { en: 'A bear', de: '', ...texts }).map((use) => use.where)

  it('counts the places that would take the text, by language', () => {
    expect(where({})).toEqual(['Home'])
    expect(where({ en: 'A brown bear' })).toEqual(['Home', 'Team'])
    expect(where({ de: 'Ein Bär' })).toEqual(['Home', 'Start'])
    expect(where({ en: ' ' })).toEqual([])
    expect(fillableUses([{ where: 'Home', alt: '' }], { '': '' }, { '': 'A bear' })).toHaveLength(1)
  })

  it('counts the places Replace everywhere leaves without a text, by language', () => {
    const shown = [
      { where: 'Home', alt: 'A bear', locale: 'en' },
      { where: 'Start', alt: 'Ein Bär', locale: 'de' },
      { where: 'About', alt: 'Our mascot', locale: 'en' },
      { where: 'Team', alt: 'Image', locale: 'en' },
      { where: 'Site settings › social preview image', locale: 'en' },
    ]
    const before = { en: 'A bear', de: 'Ein Bär' }
    const lost = (to: Record<string, string>) => undescribedUses(shown, before, to).map((use) => use.where)
    expect(lost({})).toEqual(['Home', 'Start'])
    expect(lost({ en: 'A fox', de: '' })).toEqual(['Start'])
    expect(lost({ en: 'A fox', de: 'Ein Fuchs' })).toEqual([])
  })

  it('knows a changed text from one with a space too many', () => {
    expect(libraryTexts(bear, null)).toEqual({ '': 'A bear' })
    expect(textsChanged({ '': 'A bear' }, { '': 'A bear ' })).toBe(false)
    expect(textsChanged({ '': 'A bear' }, { '': '' })).toBe(true)
  })

  it('shows whole batches up to an image', () => {
    expect([0, 39, 40, 95].map((index) => batchesTo(index, 40))).toEqual([40, 40, 80, 120])
  })

  it('names the kind of file', () => {
    expect(['a.jpg', 'b.min.webp'].map(fileTypeOf)).toEqual(['JPEG', 'WEBP'])
  })
})
