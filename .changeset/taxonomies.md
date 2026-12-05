---
"bearminion": minor
"create-bearminion": minor
---

Taxonomies: categories and tags. Declare them with `defineTaxonomies({ categories: taxonomy({ hierarchical: true }), tags: taxonomy() })` in the content model and bind them to content types with `multi({ taxonomies: { categories: { required: true }, tags: { multiple: true } } })`. Each term is its own file in `content/taxonomies/<id>/<slug>.json`, and an entry keeps the slugs of its terms in `terms`, so renaming a term never touches an entry. A site without taxonomies builds exactly as before.
