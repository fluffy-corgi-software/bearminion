import { describe, expect, it } from 'vitest'
import home from '../../templates/default/content/pages/index.json'
import { sectionDefinitions, sectionSchema, sectionTypes } from '../../templates/default/src/components/sections/definitions'
import { sectionEntry } from '../../templates/default/src/stories/sample'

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
