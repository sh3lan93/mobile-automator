#!/usr/bin/env python3
"""Generate `docs/changelog.md` from the repo's `CHANGELOG.md`.

`docs/changelog.md` used to be a hand-maintained copy that silently fell eight
months behind: it stopped at 0.10.0 while `CHANGELOG.md` reached 1.1.0 and
`package.json` read 1.2.0-rc.1, so the published page told readers the tool was
a pre-1.0 release. Generating it on every docs build removes the drift.

`CHANGELOG.md` is written for people reading the repo, so it links to repo paths
(`docs/reference/stability.md`, `MIGRATION.md`, `templates/...`). Those do not
resolve inside the built site, so every relative Markdown link is rewritten to
an absolute GitHub blob URL. Unresolvable links are what made `mkdocs build
--strict` abort.

Usage:
    python scripts/build_changelog_page.py
"""

from __future__ import annotations

import os
import re

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SOURCE = os.path.join(REPO_ROOT, "CHANGELOG.md")
TARGET = os.path.join(REPO_ROOT, "docs", "changelog.md")
BLOB = "https://github.com/sh3lan93/mobile-automator/blob/main"

# `[text](target)` — target is captured so it can be rewritten or dropped.
LINK_RE = re.compile(r"\[([^\]]+)\]\(([^)\s]+)([^)]*)\)")

FRONTMATTER = """---
title: "Changelog & Release Notes"
description: "Release history for Greenlight: new features, breaking changes, and migration notes for every version."
---

# Changelog

Every release of Greenlight, newest first (releases before 2.0 were published
as `mobile-automator`). This page is generated from
[CHANGELOG.md]({blob}/CHANGELOG.md) on each docs build, so it cannot fall
behind the package.

""".format(blob=BLOB)


def rewrite_target(target: str) -> str | None:
    """Absolute URL for a repo-relative link, or None to leave it alone.

    Anchors and absolute URLs pass through untouched. Repo paths that exist on
    GitHub become blob URLs; anything else (a bare filename that is not a page
    in this repo, a `templates/` path that was never published) is dropped so
    the link does not 404 on the site.
    """
    if target.startswith(("http://", "https://", "#", "mailto:")):
        return target
    if target.startswith("/"):
        return BLOB + target
    if not re.search(r"\.(md|json|ya?ml|js|ts|sh)$", target):
        # Not a file reference (e.g. a bare word, a comparison, a command).
        return None
    if os.path.exists(os.path.join(REPO_ROOT, target)):
        return f"{BLOB}/{target}"
    return None


def main() -> None:
    with open(SOURCE, encoding="utf-8") as fh:
        changelog = fh.read()

    # Start at the first release heading: everything above it is the file's own
    # preamble, which the generated frontmatter replaces.
    match = re.search(r"^## \[", changelog, re.MULTILINE)
    body = changelog[match.start() :] if match else changelog

    dropped = 0

    def fix(link: re.Match[str]) -> str:
        nonlocal dropped
        text, target, trailing = link.group(1), link.group(2), link.group(3)
        resolved = rewrite_target(target)
        if resolved is None:
            dropped += 1
            # Keep the words, drop the dead link.
            return text
        return f"[{text}]({resolved}{trailing})"

    body = LINK_RE.sub(fix, body)

    with open(TARGET, "w", encoding="utf-8") as fh:
        fh.write(FRONTMATTER + body)

    versions = re.findall(r"^## \[?(\d+\.\d+\.\d+)", body, re.MULTILINE)
    print(f"  docs/changelog.md: {len(versions)} releases, newest {versions[0] if versions else '?'}")
    print(f"  {dropped} unresolvable links reduced to plain text")


if __name__ == "__main__":
    main()
