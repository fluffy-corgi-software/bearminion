---
"bearminion": patch
"create-bearminion": patch
---

Entries of a type with its own `draft` field (the starter's Blog) get the same Status control as pages, Published or Draft, instead of a Draft switch among the Fields. It still writes `fields.draft`, so files and builds read as before, and New entry offers "Start as a draft" for these types too.
