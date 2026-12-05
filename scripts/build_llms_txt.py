#!/usr/bin/env python3
"""Generate `llms.txt` and `llms-full.txt` from a built MkDocs site.

`mauto`'s users are AI coding agents, so the docs need a machine-readable index
that does not require crawling. Rather than hand-maintain a list that silently
drifts from what shipped, this reads the built site: every URL comes from
`sitemap.xml` and every summary from the page's own `<meta name="description">`
and `<h1>`. A page that is excluded from the build cannot appear here.

Usage:
    python scripts/build_llms_txt.py site
"""

from __future__ import annotations

import html
import os
import re
import sys
from xml.etree import ElementTree

SITEMAP_NS = "{http://www.sitemaps.org/schemas/sitemap/0.9}"

# Pages that are navigation chrome rather than answers. An agent reading these
# gets a table of contents, not content.
SKIP_SUFFIXES = (
    "/contributing/",
    "/changelog/",
)

# Order the index by how likely a question is to need the page, not by URL.
# Anything not listed falls to the end, alphabetically.
PRIORITY = [
    "/",
    "/claude-code-mobile-testing/",
    "/how-ai-agents-test-mobile-apps/",
    "/mobile-mcp/",
    "/getting-started/quick-start/",
    "/getting-started/installation/",
    "/react-native-test-automation/",
    "/flutter-test-automation/",
    "/ci/github-actions/",
    "/vs/maestro/",
    "/vs/appium/",
    "/case-studies/notesnook/",
    "/reference/cli-verbs/",
    "/reference/assertions/",
    "/reference/schema/",
    "/reference/result-schema/",
    "/faq/",
]

TITLE_RE = re.compile(r"<title>(.*?)</title>", re.IGNORECASE | re.DOTALL)
H1_RE = re.compile(r"<h1[^>]*>(.*?)</h1>", re.IGNORECASE | re.DOTALL)
DESC_RE = re.compile(
    r'<meta\s+name="description"\s+content="([^"]*)"', re.IGNORECASE
)
# mkdocs-material renders `toc.permalink: true` as an anchor inside each
# heading. Its glyph is part of the tag's text content, so stripping tags alone
# leaves a stray "¶" in every title.
HEADERLINK_RE = re.compile(r'<a class="headerlink".*?</a>', re.IGNORECASE | re.DOTALL)
TAG_RE = re.compile(r"<[^>]+>")


def strip_tags(value: str) -> str:
    return html.unescape(TAG_RE.sub("", HEADERLINK_RE.sub("", value))).strip()


def read_page(site_dir: str, url_path: str) -> dict | None:
    """Read one built page's title, H1 and description."""
    rel = url_path.strip("/")
    candidate = os.path.join(site_dir, rel, "index.html") if rel else os.path.join(site_dir, "index.html")
    if not os.path.isfile(candidate):
        return None
    with open(candidate, encoding="utf-8", errors="replace") as fh:
        markup = fh.read()

    title = TITLE_RE.search(markup)
    h1 = H1_RE.search(markup)
    desc = DESC_RE.search(markup)
    return {
        "title": strip_tags(title.group(1)) if title else "",
        "h1": strip_tags(h1.group(1)) if h1 else "",
        "description": html.unescape(desc.group(1)).strip() if desc else "",
    }


def sitemap_urls(site_dir: str) -> list[tuple[str, str]]:
    """Every sitemap URL as `(path relative to site_dir, absolute URL)`.

    Sitemap `<loc>` values are absolute and include the site's base path (this
    site is served from `/mobile-automator/`), which does not exist inside the
    build directory. Strip the longest leading prefix that is not present on
    disk, so the script works for a root-served site and a project-page site
    alike without being told which it is.

    The absolute URL is what `llms.txt` publishes. A bare path is resolved
    against the URL the agent fetched it from, so this project page's homepage
    entry `/` resolved to the host root and 404'd; an absolute URL cannot
    drift that way when the site moves.
    """
    path = os.path.join(site_dir, "sitemap.xml")
    if not os.path.isfile(path):
        raise SystemExit(f"no sitemap at {path}; run `mkdocs build` first")
    root = ElementTree.parse(path).getroot()
    locs = [(loc.text or "").strip() for loc in root.iter(f"{SITEMAP_NS}loc")]
    locs = [loc for loc in locs if loc]
    absolute = [re.sub(r"^https?://[^/]+", "", loc) or "/" for loc in locs]

    # Longest common prefix of path SEGMENTS across every URL. Using segments
    # rather than characters avoids treating `/docs-guide/` as sharing a prefix
    # with `/docs/`.
    split = [[p for p in a.strip("/").split("/") if p] for a in absolute]
    common: list[str] = []
    for column in zip(*split):
        if len(set(column)) != 1:
            break
        common.append(column[0])
    base = "/" + "/".join(common) + "/" if common else ""

    # Only treat it as a base path if the un-stripped form is absent on disk.
    # A root-served site has no common prefix, and a site whose every page
    # happens to live under one directory would otherwise be mis-stripped.
    if base and os.path.isdir(os.path.join(site_dir, base.strip("/"))):
        base = ""

    return [
        # `base` ends in `/`, so stripping it can leave a path with no leading
        # slash ("changelog/"). SKIP_SUFFIXES and PRIORITY are written with one,
        # so neither ever matched and the index fell back to alphabetical order
        # with the navigation-chrome pages still in it.
        (rel if rel.startswith("/") else "/" + rel, loc)
        for rel, loc in ((a[len(base) :] or "/", loc) for a, loc in zip(absolute, locs))
    ]


def rank(url_path: str) -> tuple[int, str]:
    try:
        return (PRIORITY.index(url_path), url_path)
    except ValueError:
        return (len(PRIORITY), url_path)


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    site_dir = sys.argv[1]

    rows: list[tuple[str, str, dict]] = []
    for url_path, absolute_url in sitemap_urls(site_dir):
        if url_path.endswith(SKIP_SUFFIXES):
            continue
        page = read_page(site_dir, url_path)
        if page and (page["h1"] or page["title"]):
            rows.append((url_path, absolute_url, page))
    rows.sort(key=lambda row: rank(row[0]))

    lines = [
        "# mobile-automator",
        "",
        "> `mauto` is an open-source, host-agnostic CLI that turns any AI coding",
        "> agent into a mobile QA engineer. The agent decides what to test and",
        "> judges agent-decided assertions; `mauto` performs deterministic device",
        "> actions through mobile-mcp and emits a uniform JSON envelope.",
        "",
        "Install: `npm i -g mobile-automator`. Source: https://github.com/sh3lan93/mobile-automator",
        "",
        "## Pages",
        "",
    ]
    for url_path, absolute_url, page in rows:
        name = page["h1"] or page["title"]
        summary = page["description"] or ""
        lines.append(f"- [{name}]({absolute_url})" + (f": {summary}" if summary else ""))

    lines += [
        "",
        "## Notes for agents",
        "",
        "- Assertions split three ways: mechanical types are decided by `mauto assert`",
        "  over the element list; `screenshot_match` is a pixel diff against a stored",
        "  baseline; the rest return `needs_agent` for the host agent to judge.",
        "- A scenario using only mechanical assertions plus recorded `screenshot_match`",
        "  baselines replays to a verdict with no agent present. That is the CI path.",
        "- iOS simulators are verified in CI. Real iOS devices are not verified.",
        "- Every verb returns `{ok, data, error, hint, schema_version}`.",
        "",
    ]

    with open(os.path.join(site_dir, "llms.txt"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines))

    # llms-full.txt: the same index with each page's full text, for agents that
    # want one fetch instead of N. Built from the rendered article body so it
    # matches what a reader sees.
    full = [f"# mobile-automator\n\n> Generated from the built site.\n"]
    for url_path, absolute_url, page in rows:
        rel = url_path.strip("/")
        candidate = os.path.join(site_dir, rel, "index.html") if rel else os.path.join(site_dir, "index.html")
        with open(candidate, encoding="utf-8", errors="replace") as fh:
            markup = fh.read()
        article = re.search(r"<article[^>]*>(.*?)</article>", markup, re.IGNORECASE | re.DOTALL)
        body = strip_tags(article.group(1)) if article else ""
        body = re.sub(r"\n{3,}", "\n\n", body)
        if not body:
            continue
        full.append(f"\n\n---\n\n## {page['h1'] or page['title']}\n\nURL: {absolute_url}\n\n{body}")

    with open(os.path.join(site_dir, "llms-full.txt"), "w", encoding="utf-8") as fh:
        fh.write("".join(full))

    print(f"  {len(rows)} pages indexed")
    print(f"  llms.txt      {os.path.getsize(os.path.join(site_dir, 'llms.txt'))} bytes")
    print(f"  llms-full.txt {os.path.getsize(os.path.join(site_dir, 'llms-full.txt'))} bytes")


if __name__ == "__main__":
    main()
