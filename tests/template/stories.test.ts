import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import home from '../../templates/default/content/pages/index.json'
import { siteDefinition } from '../../templates/default/src/components/organisms/site-definition'
import { sectionDefinitions, sectionSchema, sectionTypes } from '../../templates/default/src/components/sections/definitions'
import { renderWithPaths, sectionArgTypes, siteArgTypes } from '../../templates/default/src/stories/options'
import { sectionEntry, site } from '../../templates/default/src/stories/sample'

const onHomePage = home.sections.map((section) => section.type)

describe('the sample sections of the stories', () => {
  // A story that throws fails the whole Storybook build, and the home page is the owner's to change.
  it('has a valid section for every type, whatever the home page holds', () => {
    for (const type of sectionTypes) {
      const { section } = sectionEntry(type)
      expect(section.type).toBe(type)
      expect(sectionSchema.safeParse(section).error?.issues, type).toBeUndefined()
    }
    expect(sectionTypes.some((type) => !onHomePage.includes(type))).toBe(true)
  })

  it('takes the section and its place from the home page when it is there', () => {
    const { section, index } = sectionEntry('faq')
    expect(index).toBe(onHomePage.indexOf('faq'))
    expect(section).toEqual(home.sections[index])
  })

  it('starts from the section’s own defaults when it is not', () => {
    const { section, index } = sectionEntry('pricing')
    expect(onHomePage).not.toContain('pricing')
    expect(index).toBe(0)
    expect(section.props).toEqual(sectionDefinitions.pricing.defaults)
    expect(section.variant).toBe(sectionDefinitions.pricing.defaultVariant)
  })
})

describe('the controls of the stories', () => {
  const props = (args: Record<string, unknown>) => renderWithPaths(args, { component: undefined }).props
  const at = (value: unknown, name: string) =>
    name.split('.').reduce<unknown>((parent, key) => (parent as Record<string, unknown> | undefined)?.[key], value)

  it('puts a value named by a path into its object, and leaves the story’s own object as it is', () => {
    const { section } = sectionEntry('hero')
    const before = structuredClone(section)
    expect(props({ 'section.variant': 'centered', section, index: 2, 'section.props.button': false })).toEqual({
      index: 2,
      section: { ...before, variant: 'centered', props: { ...before.props, button: false } },
    })
    expect(section).toEqual(before)
  })

  it('keeps the story’s value while a control has none, as after a reset', () => {
    const { section } = sectionEntry('hero')
    expect(props({ section, 'section.variant': undefined, 'section.props.button': undefined })).toEqual({ section })
  })

  // A name that leads nowhere is a control that changes nothing, and Storybook does not say so.
  it('has only paths and choices the schemas know', () => {
    type ArgTypes = ReturnType<typeof sectionArgTypes>
    const withPath = (argTypes: ArgTypes) => Object.entries(argTypes).filter(([name]) => name.includes('.'))
    const values = (argType: ArgTypes[string]): readonly unknown[] => {
      if ('options' in argType && argType.options) return argType.options
      if (argType.control === 'boolean') return [true, false]
      return argType.control === 'text' ? ['typed'] : [1]
    }
    for (const type of sectionTypes) {
      const { section } = sectionEntry(type)
      const controls = withPath(sectionArgTypes(type))
      expect(controls.length, type).toBeGreaterThan(0)
      for (const [name, argType] of controls) {
        for (const value of values(argType)) {
          const drawn = sectionSchema.parse(props({ section, [name]: value }).section)
          expect(at({ section: drawn }, name), `${type}: ${name}`).toBe(value)
        }
      }
    }
    for (const [name, argType] of [...withPath(siteArgTypes('header')), ...withPath(siteArgTypes('footer'))]) {
      for (const value of values(argType)) {
        const drawn = siteDefinition.schema.parse(props({ site, [name]: value }).site)
        expect(at({ site: drawn }, name), name).toBe(value)
      }
    }
  })

  it('are drawn by every story that has them', () => {
    const components = path.resolve(import.meta.dirname, '../../templates/default/src/components')
    const stories = fs
      .readdirSync(components, { recursive: true })
      .map(String)
      .filter((file) => file.endsWith('.stories.ts'))
      .map((file) => ({ file, text: fs.readFileSync(path.join(components, file), 'utf8') }))
      .filter(({ text }) => /\b(section|site)ArgTypes\(/.test(text))
    expect(stories.length).toBe(sectionTypes.length + 2)
    expect(stories.filter(({ text }) => !text.includes('render: renderWithPaths')).map(({ file }) => file)).toEqual([])
  })
})
