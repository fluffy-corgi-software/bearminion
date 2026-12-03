---
"bearminion": patch
"create-bearminion": patch
---

A section whose `optional` lists only item keys (`optional: { items: { blocks: [...] } }`, no `props`) no longer breaks the editor: opening its Section tab threw and froze the inspector, and saving a page with it failed. `props` may now be left out and reads as none.
