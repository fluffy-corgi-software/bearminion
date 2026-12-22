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
})
