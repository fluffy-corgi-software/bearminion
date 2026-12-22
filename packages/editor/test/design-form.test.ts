// @vitest-environment happy-dom
import { h, render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { DesignForm } from '../src/ui/design-form.js'

describe('the Design tab', () => {
  const container = document.createElement('div')
  afterEach(() => render(null, container))

  it('shows the contrast of a color below 4.5:1 on its own override row, and keeps the summary', () => {
    const colors = { customTones: true, tones: { light: { base: { muted: '#b0b0b0' } } } }
    act(() => render(h(DesignForm, { colors, modeControl: null, onChange: () => {} }), container))
    const rows = [...container.querySelectorAll('.bm-override-row')]
    const flagged = rows.filter((row) => row.querySelector('.bm-contrast-flag'))
    expect(flagged.map((row) => row.querySelector('.bm-override-label')?.firstChild?.textContent)).toEqual(['Background', 'Muted text'])
    const flag = flagged[1]?.querySelector('.bm-contrast-flag')
    expect(flag?.querySelector('[aria-hidden]')?.textContent).toMatch(/^\d\.\d:1$/)
    expect(flag?.getAttribute('title')).toMatch(/^Below 4\.5:1: muted text \d\.\d:1$/)
    expect(container.querySelector('.bm-contrast-list')?.textContent).toContain('Light · base · muted text')
  })

  it('marks the mode and tone tabs that hold a pair below 4.5:1, and a summary line opens its tab', () => {
    const colors = { customTones: true, tones: { light: { inverse: { muted: '#5a5a5a' } } } }
    act(() => render(h(DesignForm, { colors, modeControl: null, onChange: () => {} }), container))
    const tabs = (label: string) => [...container.querySelectorAll(`[aria-label="${label}"] [role="radio"]`)]
    const marked = (label: string) =>
      tabs(label)
        .filter((tab) => tab.querySelector('.bm-seg-dot-warn'))
        .map((tab) => tab.firstChild?.nextSibling?.textContent)
    expect(marked('Mode to edit')).toEqual(['Light'])
    expect(marked('Tone to edit')).toEqual(['Inverse'])
    // Base is open, so no row here carries a flag; the summary line jumps to Inverse, where the rows do.
    expect(container.querySelectorAll('.bm-override-row .bm-contrast-flag')).toHaveLength(0)
    const line = [...container.querySelectorAll<HTMLButtonElement>('.bm-contrast-list button')].find((button) =>
      button.textContent?.includes('inverse · muted text'),
    )
    act(() => line?.click())
    expect(tabs('Tone to edit').find((tab) => tab.getAttribute('aria-checked') === 'true')?.textContent).toContain('Inverse')
    expect(container.querySelectorAll('.bm-override-row .bm-contrast-flag').length).toBeGreaterThan(0)
  })
})
