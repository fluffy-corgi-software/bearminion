import { useState } from 'preact/hooks'

/** The ticked rows of a list, by their keys. Every change starts from the latest selection: two quick ticks both count. */
export function useSelection() {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())

  function set(keys: readonly string[], on: boolean) {
    setSelected((previous) => {
      const next = new Set(previous)
      for (const key of keys) {
        if (on) next.add(key)
        else next.delete(key)
      }
      return next
    })
  }

  /** True when every one of `keys` is ticked, and there is one. */
  const allOf = (keys: readonly string[]): boolean => keys.length > 0 && keys.every((key) => selected.has(key))

  return {
    selected,
    allOf,
    toggle: (key: string) =>
      setSelected((previous) => {
        const next = new Set(previous)
        if (!next.delete(key)) next.add(key)
        return next
      }),
    /** The tick above the rows: all of `keys`, or none of them when they all are already. */
    toggleAll: (keys: readonly string[]) => set(keys, !allOf(keys)),
    clear: () => setSelected(new Set()),
  }
}
