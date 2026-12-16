---
"bearminion": patch
"create-bearminion": patch
---

Redirects: an address that stops a deploy no longer gets into the list, or no longer stops it.

- **On Vercel, run `npx bearminion add redirects` once more and commit `vercel.ts`.** A redirect to a valid address with `:` or `(` in it, such as `https://en.wikipedia.org/wiki/Help:Contents`, was read by Vercel as a pattern and refused, and the whole deploy with it. The command replaces the file 1.30.0 wrote, unless you have edited it, and the Redirects screen says so until it is done. New sites start with the new file.
- **To** refuses control characters, which a paste can bring along unseen. A space, a quote or an address that starts with neither `/` nor `http(s)://` was refused already; now the dialog says so at once, without asking the server, and marks the field. The address to send visitors to when a page is deleted works the same.
- **To** on your own site is kept in the letters its slugs use: `/pocałunek-łez` is saved as `/pocalunek-lez`, also when pasted with its codes (`%C5%82`). Links to other sites and names of files stay as typed.
