---
"bearminion": minor
"create-bearminion": minor
---

Redirects: send visitors of an old address to a page that exists. They are kept in `content/redirects.json`, a site without that file builds exactly as before, and no file of your site has to change.

- **Settings → Redirects:** a list of old addresses and where each goes, a page on the site or a whole link, searched, sorted and paged like the content lists. A row is added and changed in a dialog, where the new address is picked from the published pages or typed and the type is permanent (301, 308) or temporary (302, 307; a new one starts as 307), and carries the dates it was added and last changed. A row whose old address is a published page, or whose new one is no published page, is refused with the reason; chains are shortened and loops refused.
- **Deleting a published page or entry** can redirect its old address in the same dialog. The delete and the redirect are one write, so one commit, or one pull request with `mode: 'pr'`.
- **Changing the slug** of a published page or entry redirects the old address to the new one, unless you turn that off under the slug.
- **The build** hands the redirects to Astro's `redirects`, which writes a page at each old address that sends the visitor on. A row that stopped working is left out with a warning. `astro dev` follows the list as it is, without a restart.
- **Real 301s:** `siteRedirects(model, content)` from `bearminion` gives the checked list for the file your host reads, with examples for nginx, Netlify, Cloudflare and Vercel in the docs. `loadContent()` returns the stored rows as `redirects`.
- **API:** `GET`, `POST`, `PUT` and `DELETE /redirects`, `?redirect=` on the delete of a page or entry, and `redirect: true` with a rename (`/save` and `/rename`).
