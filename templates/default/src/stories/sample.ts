import type { Site } from '../components/organisms/site-definition'
import { sectionDefinitions, sectionSchema, type Section, type SectionType } from '../components/sections/definitions'
import home from '../../content/pages/index.json'
import siteJson from '../../content/site.json'

/** Site chrome from `content/site.json`, shared by organism stories. */
export const site = siteJson as Site

const sections = home.sections as Section[]

/**
 * A section of the home page, plus its index in that page. A type the home page does not hold starts from its own
 * defaults, as it does when the editor adds it: one story that throws fails the whole Storybook build.
 */
export function sectionEntry<T extends SectionType>(
  type: T,
): {
  section: Extract<Section, { type: T }>
  index: number
} {
  const index = sections.findIndex((item) => item.type === type)
  const section = sections[index] ?? sectionSchema.parse({ id: type, type, props: sectionDefinitions[type].defaults })
  return { section: section as Extract<Section, { type: T }>, index: Math.max(index, 0) }
}
