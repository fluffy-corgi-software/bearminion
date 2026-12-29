import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { isAtLeast, minimumOf, unsupportedNode } from '../src/node-version.js'

const engines = (file: string) =>
  (JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8')) as { engines: { node: string } }).engines.node

describe('the Node.js minimum', () => {
  it("is the one of the starter's Astro", () => {
    // Fails when an Astro update raises its minimum: change engines.node here and the version in the docs with it.
    expect(engines('../package.json')).toBe(engines('../../../templates/default/node_modules/astro/package.json'))
  })

  it('is what the docs promise', () => {
    const minimum = minimumOf(engines('../package.json'))
    for (const file of [
      'README.md',
      'CONTRIBUTING.md',
      'docs/README.md',
      'docs/getting-started.md',
      'packages/create-bearminion/README.md',
      'packages/editor/README.md',
    ]) {
      const text = readFileSync(new URL(`../../../${file}`, import.meta.url), 'utf8')
      expect(text, file).toMatch(new RegExp(`Node(?:\\.js\\]\\(https://nodejs\\.org\\))? ${minimum.replaceAll('.', '\\.')} or newer`))
    }
  })
})

describe('isAtLeast', () => {
  it.each([
    ['22.23.4', true],
    ['22.24.0', true],
    ['23.0.0', true],
    ['26.0.0-nightly', true],
    ['22.23.3', false],
    ['22.12.0', false],
    ['20.30.9', false],
  ])('%s against 22.23.4: %s', (version, expected) => {
    expect(isAtLeast(version, '22.23.4')).toBe(expected)
  })
})

describe('unsupportedNode', () => {
  it('names both versions and says that nothing was created', () => {
    const message = unsupportedNode({ node: '22.12.0' }, '>=22.23.4')
    expect(message).toContain('22.12.0')
    expect(message).toContain('22.23.4')
    expect(message).toContain('Nothing was created')
  })

  it('is silent on a supported version and in StackBlitz', () => {
    expect(unsupportedNode({ node: '24.0.0' }, '>=22.23.4')).toBeNull()
    expect(unsupportedNode({ node: '22.22.0', webcontainer: '1.6.0' }, '>=22.23.4')).toBeNull()
  })

  it('refuses a range it cannot read', () => {
    expect(() => minimumOf('^22.23.4 || >=24')).toThrow('engines.node')
  })
})
