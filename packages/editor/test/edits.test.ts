// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { createDocumentStore } from '../src/ui/state/document.js'
import { createEdits } from '../src/ui/state/edits.js'
import type { LivePreview } from '../src/ui/state/live-preview.js'
import type { SiteDraft } from '../src/ui/types.js'

describe('edits to the site draft', () => {
  it('redraws the footer when an optional field is filled or emptied in the sidebar', () => {
    const doc = createDocumentStore()
    doc.site.value = { name: 'Acme', footer: { variant: 'simple', badge: 'Built with BearMinion', columns: [] } } as unknown as SiteDraft
    const preview = { schedulePage: vi.fn(), scheduleSite: vi.fn() } as unknown as LivePreview
    const edits = createEdits(doc, preview)
    edits.writeOrClear('footer.badge', '')
    expect((doc.site.value as unknown as { footer: Record<string, unknown> }).footer.badge).toBeUndefined()
    expect(preview.scheduleSite).toHaveBeenCalledTimes(1)
    edits.writeOrClear('footer.badge', 'New')
    expect(preview.scheduleSite).toHaveBeenCalledTimes(2)
    // A value the header and footer do not draw redraws nothing.
    edits.writeOrClear('analytics.head', '')
    expect(preview.scheduleSite).toHaveBeenCalledTimes(2)
    expect(preview.schedulePage).not.toHaveBeenCalled()
  })
})
