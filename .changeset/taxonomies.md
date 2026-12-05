---
"bearminion": minor
"create-bearminion": minor
---

Taxonomies: categories and tags. Declare them with `defineTaxonomies({ categories: taxonomy({ hierarchical: true }), tags: taxonomy() })` in the content model and bind them to content types with `multi({ taxonomies: { categories: { required: true }, tags: { multiple: true } } })`. Each term is its own file in `content/taxonomies/<id>/<slug>.json`, and an entry keeps the slugs of its terms in `terms`, so renaming a term never touches an entry. A site without taxonomies builds exactly as before. In the editor API (local and hosted), terms are listed with how many entries use each, created, edited, re-keyed and deleted; a term in use is never deleted or re-keyed, and an entry's terms are checked on save (`required` when it is published). In pull-request mode each term gets its own pull request. In the editor, a Taxonomies group in the navigation opens each taxonomy's terms (add, edit, delete, with how many entries use each), and an entry's Page tab gets a Terms group with a picker per taxonomy its type uses.
