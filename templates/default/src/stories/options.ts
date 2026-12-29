import type { Option } from 'bearminion'
import { atomOptions } from '../components/atoms/options'
import { siteDefinition } from '../components/organisms/site-definition'
import { sectionOptions, type SectionType } from '../components/sections/definitions'

type ArgType = {
  control: 'select' | 'boolean' | 'text' | { type: 'number'; min?: number; max?: number; step?: number }
  options?: readonly string[]
}

function controlFor(option: Option): ArgType {
  if (option.type === 'enum') return { control: 'select', options: option.choices }
  if (option.type === 'boolean') return { control: 'boolean' }
  if (option.type === 'number') {
    return { control: { type: 'number', min: option.min, max: option.max, step: 0.05 } }
  }
  return { control: 'text' }
}

/** Storybook controls for a section's design-system options, named by their path in the `section` arg. */
export function sectionArgTypes(type: SectionType): Record<string, ArgType | { control: false }> {
  const argTypes: Record<string, ArgType | { control: false }> = {
    section: { control: false },
    index: { control: false },
  }
  for (const option of sectionOptions[type]) {
    const key =
      option.name === 'variant' || option.name === 'tone' || option.name === 'motion'
        ? `section.${option.name}`
        : `section.props.${option.name}`
    argTypes[key] = controlFor(option)
  }
  return argTypes
}

const headerOptionNames = ['header.variant', 'header.tone', 'header.sticky', 'theme.mode', 'theme.motion']
const footerOptionNames = ['footer.variant', 'footer.tone', 'footer.badge', 'theme.mode']

/** Storybook controls for site chrome, named by their path in the `site` arg. */
export function siteArgTypes(scope: 'header' | 'footer'): Record<string, ArgType | { control: false }> {
  const names = scope === 'header' ? headerOptionNames : footerOptionNames
  const argTypes: Record<string, ArgType | { control: false }> = {
    site: { control: false },
  }
  for (const name of names) {
    const option = siteDefinition.options.find((item) => item.name === name)
    if (!option) continue
    argTypes[`site.${name}`] = controlFor(option)
  }
  return argTypes
}

type Args = Record<string, unknown>

/** A copy of `target` with `value` at `path`, such as `section.props.columns`. */
function setAt(target: Args, path: string, value: unknown): Args {
  const dot = path.indexOf('.')
  if (dot < 0) return { ...target, [path]: value }
  const key = path.slice(0, dot)
  return { ...target, [key]: setAt((target[key] ?? {}) as Args, path.slice(dot + 1), value) }
}

/**
 * The `render` of a story whose controls come from `sectionArgTypes()` or `siteArgTypes()`. Storybook passes args by
 * name, so `section.variant` would reach the component as a prop called that, which nothing reads. This puts it into
 * the `section` arg.
 */
export function renderWithPaths(args: Args, { component }: { component: unknown }) {
  const props = Object.entries(args)
    // A control nobody set, or one that was reset, has no value: the story keeps its own.
    .filter(([, value]) => value !== undefined)
    // Whole args first, so that a path finds the object it points into.
    .sort(([a], [b]) => Number(a.includes('.')) - Number(b.includes('.')))
    .reduce<Args>((result, [path, value]) => setAt(result, path, value), {})
  return { component, props }
}

export const logoArgTypes = {
  name: { control: 'text' as const },
  em: { control: 'text' as const },
  size: { control: 'select' as const, options: ['sm', 'md', 'lg'] },
  stacked: { control: 'boolean' as const },
}

export function atomChoices(group: keyof typeof atomOptions, name: string): readonly string[] {
  const option = atomOptions[group].find((item) => item.name === name)
  return option?.type === 'enum' ? option.choices : []
}
