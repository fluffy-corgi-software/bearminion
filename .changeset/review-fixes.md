---
"bearminion": minor
"create-bearminion": minor
---

Edit a blog post's title and excerpt on the page, delete the page you are on, and fixes from a review of the whole package.

**Two starter files changed:** `src/components/organisms/EntryHeader.astro` (title and excerpt typed on the page) and `src/components/organisms/Footer.astro` (the badge in every layout). They belong to no section, so `npx bearminion status` does not list them: a site made before takes them from the starter, or from `node_modules/bearminion/registry/default/files/src/components/organisms/`. Everything else works after updating the package.

**Your work in the editor**

- **An entry's title and excerpt are typed on the page**, like a section's text, and a click on its date opens the date in the sidebar. A change made in the sidebar or by undo shows in the header at once; an empty excerpt is hidden until it has text. (Starter `EntryHeader.astro`.)
- **Editing a section of a blog post no longer drops its header** and its links to the previous and next posts from the page until the next reload.
- **Duplicating, publishing or deleting from a list no longer reloads the page** a second later, which dropped unsaved edits, or asks about them after every action.
- **Media asks before it deletes an image.**
- **The page that is open can be deleted** from its list. Its unsaved edits go with it, and the editor opens the type's list page, or the home page.
- **Each color override on Design shows its contrast** when it is below 4.5:1, on the row of that color, with the lowest ratio and the pairs it fails. The Light/Dark and tone tabs that hold such a pair carry a dot, and a line of the summary opens its tab.
- **The footer badge shows in every footer layout.** Only Columns drew it, while the Footer tab offered it for all three. (Starter `Footer.astro`.) Emptying the badge, the footer text or the legal line in the sidebar removes it from the page at once, not after a reload.
- **Duplicating, deleting or publishing an entry from a list no longer throws away unsaved edits** to the page that is open. Only the lists are read again.
- **A click on a link in a rich text opens that link.** A link written in inline code or in `***bold italic***` before it was counted too, so the editor opened and changed the wrong one.
- **A page that cannot be loaded says so, and why.** Every failure read as "this address is not a content document".

**Content**

- **A category cannot get the slug `page`** through a change of slug either. It was accepted, and then none of the taxonomy's terms loaded.
- **Translating a single that was never saved** is refused while it lacks the fields its type requires. The copy stopped the next build.
- **An image or video still in use is not deleted:** a taxonomy's archive page, a term, and the pages and site settings of other languages are checked too. Before, the delete went through and the image was missing there.
- **An image is not deleted while a content file cannot be read**, as it may be used there. `DELETE /images/:filename` answers `409` `usage_unknown` and names the files.
- An image or video that is there but cannot be deleted, a locked file say, is no longer reported as not found.

**Forms and the hosted editor**

- **A post from a page without JavaScript can no longer be sent on to another site.** An address on your own host starting with `//` became the address of another one in the redirect.
- **Sign out from the editor:** your GitHub login sits above Collapse in the navigation, and a click on it opens **Sign out**. It asks first when there are unsaved changes. Signing out revokes your GitHub token, so a copied cookie stops working on GitHub too, and never fails on GitHub's answer. It then opens a "Signed out" page: you are still signed in on github.com, so on a shared computer use its **Sign out of GitHub too**, or the next person can sign in to the editor as you. **Sign in again** shows GitHub's account picker.
- **A failed sign-in says why:** GitHub refused the app, the code expired, or GitHub could not be reached. GitHub's error code goes to the server log, never the secret.

**Development**

- An image that cannot be read no longer stops `astro dev`.
- `npx bearminion add locale` stops on a `content/site.json` it cannot read, where it took the site for English.
- A damaged `bearminion.lock.json`, or one a newer release wrote, is refused with the reason, and Site status shows it. It called every section up to date.
- `/rename` and `/save` refuse a new slug with the same answers.
- Types: `CreateEntryRequest` and `CreatePageRequest` are one type now and include `status` and `fields`. `ContentReadError` has `missing`.
