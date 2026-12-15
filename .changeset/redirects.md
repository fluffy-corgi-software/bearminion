---
"bearminion": minor
"create-bearminion": minor
---

Redirects: send visitors of an old address to a page that exists. They are kept in `content/redirects.json`, a site without that file builds exactly as before, and no file of your site has to change.

- **Settings → Redirects:** a list of old addresses and where each goes, a page on the site or a whole link, searched, sorted and paged like the content lists. A row is added and changed in a dialog, where the new address is picked from the published pages or typed and the type is permanent (301, 308) or temporary (302, 307; a new one starts as 307), and carries the dates it was added and last changed. A row whose old address is a published page, or whose new one is no published page, is refused with the reason; chains are shortened and loops refused.
- **Deleting a published page or entry** can redirect its old address in the same dialog. The delete and the redirect are one write, so one commit, or one pull request with `mode: 'pr'`.
- **Changing the slug** of a published page or entry redirects the old address to the new one, unless you turn that off under the slug.
- **Real redirects from the host:** a build on Netlify or Cloudflare writes the list into `_redirects`, beside the rules you have there. On Vercel a `vercel.ts` hands it over: new sites start with one, and `npx bearminion add redirects` adds it to a site made before. Other hosts get a page at each old address that sends the visitor on, and `siteRedirects(model, content)` from `bearminion` gives the checked list for a server of your own, with an nginx example in the docs. The `redirects` option of `bearminion()` names the host when the site is built elsewhere.
- **The build** leaves out a row that stopped working, with a warning. `astro dev` follows the list as it is, without a restart. `loadContent()` returns the stored rows as `redirects`.
- **API:** `GET`, `POST`, `PUT` and `DELETE /redirects`, `?redirect=` on the delete of a page or entry, and `redirect: true` with a rename (`/save` and `/rename`).
