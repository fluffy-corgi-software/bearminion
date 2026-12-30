---
"bearminion": minor
"create-bearminion": minor
---

Updates leave your stylesheet alone, an undo says when it would publish a page, translations can be published from the editor, and Media has a search.

**Updating your site:** no file of your site changes with this release. Install it, and that is all. One command does less from now on: `npx bearminion add site-files` no longer replaces `src/styles/global.css` unless you pass `--styles`.

**Updates**

- **No command replaces `src/styles/global.css` unasked.** It holds your site's fonts, colours, corners and spacing. One you never changed was replaced along with the other files, and one you changed could stop the command for all of them. Now it stays either way, and the output says so. When a release has a newer one, `npx bearminion status` prints the command that takes it: `npx bearminion add site-files --styles`. `--overwrite` replaces it too, with every other file you changed.
- **`add` names the sections it leaves on an earlier release** when it updates files under them, and prints one command that brings them along, so a page does not end up with parts of two releases by accident.

**History**

- **An undo that publishes a page says so.** Undoing "set to draft" showed a crossed-out "draft" and nothing after it. It now reads "draft → published", has the badge **Publishes it** and is never ticked for you, so undoing a heading from the same commit leaves the page a draft.
- Search engines and the sitemap in the site settings read "on" and "off" there.

**Translations**

- **The home page and the singles of another language can be published from the editor.** They start as drafts there, and only a change to the file could take them live. They now have a Status on the Page tab, and Publish and Unpublish in the Pages list. A single nobody has written in that language reads **Not translated**.
- **So can a translated blog post.** Its file had two marks of a draft and Publish removed one of them, so the post read "Published" and was missing from the site. If you have such a post, it reads "Draft" now: publish it once more.
- The Translations column shows where a single is translated. It said "None" for every single.

**Media**

- **A search in Media and in the image picker:** by file name and by the library's alt texts, in every language. "Delete selected" only takes images you can see.
- Every search in the editor looks past accents, the Polish `ł` included: `lodz` finds "Łódź".
- Escape after saving an alt text closes the image's window, not the whole screen behind it.

**Also**

- **Duplicating a blog post starts a draft**, as the docs said. The copy of a published post was public with the next build.
- **A new site's [`AGENTS.md`](https://github.com/fluffy-corgi-software/bearminion/blob/main/templates/default/AGENTS.md) tells an AI assistant how to write content files, and which command does what.** An existing site does not get the file with an update. Copy it if you want it.

For stores of your own: `POST /versions/:sha/restore` and the `restore()` of the versions port are gone, as announced with 1.32.1. `undo()` took their place.
