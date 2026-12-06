# Redirect kit for the old docs URL

The docs moved from `https://sh3lan93.github.io/mobile-automator/` to
`https://sh3lan93.github.io/glight/` when the repository was renamed (#491).
GitHub redirects a renamed repository's web and git URLs. It does not redirect
its Pages site: every old docs link answers 404.

`build.js` builds a static site that can be published at the old address. Each
page of the new site gets a page at the same old path with a
`<meta http-equiv="refresh">` and a `<link rel="canonical">` to the new URL.
A root `404.html` sends any other path to the same path on the new site.

Nothing here runs in CI and nothing is published. Publishing is the owner's
decision, because of the trade-off below.

## The trade-off

Publishing means creating a repository named `sh3lan93/mobile-automator` and
turning on Pages for it. **A repository with the old name ends GitHub's
redirect from `sh3lan93/mobile-automator` to `sh3lan93/glight`**, for web links
and for git remotes. After that:

- old links to issues, pull requests, files and releases land on the stub
  repository and answer 404;
- an old clone's `git fetch` and `git push` reach the stub, not the project.

So the choice is one of:

| | Old docs links | Old repository links and git remotes |
|---|---|---|
| Publish the stub | redirect to the new docs | break |
| Do not publish | 404 | keep redirecting |

The old repository URL is in every published `mobile-automator` package page,
changelog entry and issue link. The old docs URL is in search results and in
the README of those published packages.

## Build

Build the new site first, so the sitemap lists the pages that shipped:

```bash
python scripts/build_changelog_page.py
mkdocs build --strict
node scripts/pages-redirect/build.js \
  --sitemap site/sitemap.xml \
  --to https://sh3lan93.github.io/glight/ \
  --from-path /mobile-automator/ \
  --out /tmp/pages-redirect
```

## Publish (only after choosing the left column above)

1. Create an empty public repository named `mobile-automator` under `sh3lan93`.
2. Commit the contents of the output directory to its `main` branch.
3. In its settings, set Pages to deploy from `main`, folder `/`.
4. Open `https://sh3lan93.github.io/mobile-automator/guides/setup/` and an
   address that never existed; both must land on the new site.

To undo it, delete the stub repository. GitHub then redirects the old
repository name again.

## Test

`tests/unit/pages-redirect.test.js`.
