// @vitest-environment happy-dom
import { h, render } from 'preact'
import { act } from 'preact/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { useSelection } from '../src/ui/shell/use-selection.js'

describe('the ticked rows of a list', () => {
  const container = document.createElement('div')
  afterEach(() => render(null, container))

  function mount() {
    let latest: ReturnType<typeof useSelection> | undefined
    const List = () => {
      latest = useSelection()
      return null
    }
    act(() => render(h(List, null), container))
    return () => latest as ReturnType<typeof useSelection>
  }

  it('counts two ticks made before the list is drawn again', () => {
    const list = mount()
    const seen = list()
    act(() => {
      seen.toggle('a')
      seen.toggle('b')
    })
    expect([...list().selected]).toEqual(['a', 'b'])
    act(() => list().toggle('a'))
    expect([...list().selected]).toEqual(['b'])
  })

  it('ticks and unticks the rows shown, and keeps those on other pages', () => {
    const list = mount()
    act(() => list().toggle('elsewhere'))
    expect(list().allOf([])).toBe(false)
    act(() => list().toggleAll(['a', 'b']))
    expect(list().allOf(['a', 'b'])).toBe(true)
    act(() => list().toggleAll(['a', 'b']))
    expect([...list().selected]).toEqual(['elsewhere'])
    act(() => list().clear())
    expect(list().selected.size).toBe(0)
  })
})
