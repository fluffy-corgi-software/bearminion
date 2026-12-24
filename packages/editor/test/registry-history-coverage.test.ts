import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readRegistry } from '../src/registry/build.js'
import { readHistory } from '../src/registry/history.js'
import { groupsOf, isOwnedBySite } from '../src/registry/site-group.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const history = readHistory(path.resolve(here, '../registry-history.json'))
const templateDir = path.resolve(here, '../../../templates/default')
const registry = readRegistry({
  templateDir,
  version: '0.0.0-test',
  history,
  groups: groupsOf(templateDir),
})

describe('the real registry history', () => {
  it('goes back to 1.0, so a site made before 1.9 is recognised without a lock file', () => {
    expect(Object.keys(history)).toEqual(expect.arrayContaining(['1.0.1', '1.8.0', '1.9.3', '1.17.0']))
    expect(history['1.8.0']?.['src/components/sections/contact/Contact.astro']).toBeDefined()
  })

  it('holds earlier releases of the files outside the sections that the hosted editor needs', () => {
    for (const file of ['src/components/seo/Seo.astro', 'src/env.d.ts', 'src/pages/404.astro', 'src/pages/[...slug].astro']) {
      expect(registry.files[file]?.history.length, file).toBeGreaterThan(0)
      expect(history['1.8.0']?.[file], file).toBeDefined()
    }
  })

  it('tracks every file of the hosted group', () => {
    for (const file of registry.groups?.hosted?.files ?? []) expect(registry.files[file], file).toBeDefined()
  })

  it("lists what the locales group's files import from outside it, PoweredBy included, and tracks it", () => {
    const needs = registry.groups?.locales?.needs ?? []
    expect(needs).toContain('src/components/atoms/PoweredBy.astro')
    // Each release's copies are on record, so an older site's untouched copy is updated rather than refused.
    for (const file of ['src/lib/consent.ts', 'src/components/atoms/PoweredBy.astro']) expect(history['1.22.0']?.[file], file).toBeDefined()
    for (const file of needs) {
      expect(registry.files[file], file).toBeDefined()
      expect(file.startsWith('src/components/sections/'), file).toBe(false)
      expect(file, "the content model is the site's").not.toBe('src/lib/content-model.ts')
    }
  })

  it('tracks every starter file outside the sections, and none that belongs to the site', () => {
    const site = registry.groups?.site
    const files = site?.files ?? []
    for (const file of [
      'src/components/organisms/EntryHeader.astro',
      'src/components/organisms/Footer.astro',
      'src/components/organisms/Header.astro',
      'src/components/sections/SectionList.astro',
      'src/i18n/en.json',
      'src/layouts/Base.astro',
      'src/pages/[...slug].astro',
      'src/pages/robots.txt.ts',
      'src/styles/global.css',
    ]) {
      expect(files, file).toContain(file)
    }
    for (const file of files) {
      expect(fs.existsSync(path.join(templateDir, file)), file).toBe(true)
      expect(registry.files[file], file).toBeDefined()
      expect(isOwnedBySite(file), file).toBe(false)
      expect(file, 'story files are not part of a site').not.toMatch(/\.stories\.ts$|^src\/stories\//)
    }
    for (const file of [
      'src/components/organisms/site-definition.ts',
      'src/components/sections/definitions.ts',
      'src/components/sections/definitions.gen.ts',
      'src/dev/style-guide.astro',
      'src/lib/content-model.ts',
      'src/lib/types/index.ts',
      'src/lib/taxonomies/tags.ts',
      'src/i18n/de.json',
      'src/assets/uploads/logo.png',
    ]) {
      expect(isOwnedBySite(file), file).toBe(true)
      expect(files, file).not.toContain(file)
    }
    expect(files.some((file) => file.startsWith('src/components/sections/hero/'))).toBe(false)
  })

  it('knows the site files of earlier releases, so an untouched copy is updated without a lock', () => {
    for (const file of ['src/components/sections/SectionList.astro', 'src/pages/robots.txt.ts', 'src/components/organisms/Footer.astro'])
      expect(history['1.8.0']?.[file], file).toBeDefined()
    // The files 1.31 told people to copy by hand.
    for (const file of ['src/components/organisms/EntryHeader.astro', 'src/components/organisms/Footer.astro'])
      expect(registry.files[file]?.history, file).toContain(history['1.30.1']?.[file])
  })
})
