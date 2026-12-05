"""Emit JSON-LD for the docs site.

Structured data is generated here rather than hand-written in the theme so it
cannot drift from the content it describes:

* `SoftwareApplication` — site-wide. Version, license and install command are
  read from `package.json`, so a release bump cannot leave stale schema behind.
* `FAQPage` — only on `faq.md`. Question/answer pairs are parsed out of the
  page's own Markdown at build time, so adding a `###` question to the FAQ
  publishes its schema in the same commit.
* `TechArticle` + `BreadcrumbList` — on every content page, using the page's
  own title, description, canonical URL and git revision date.

Registered from `mkdocs.yml` under `hooks:`.
"""

from __future__ import annotations

import json
import os
import re

# ---------------------------------------------------------------------------
# Repo facts, read once. Never hardcode a version or license.
# ---------------------------------------------------------------------------

_REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))


def _package() -> dict:
    with open(os.path.join(_REPO_ROOT, "package.json"), encoding="utf-8") as fh:
        return json.load(fh)


_PKG = _package()
_VERSION = _PKG.get("version", "")
_LICENSE = _PKG.get("license", "")
_REPO_URL = _PKG.get("repository", {}).get("url", "").removesuffix(".git")
_HOMEPAGE = _PKG.get("homepage", "")
_KEYWORDS = _PKG.get("keywords", [])

# The built file collection, captured by on_files for breadcrumb resolution.
_FILES = []

# The FAQ page, by source path. Matched against page.file.src_path.
_FAQ_SRC = "faq.md"

# `### Question?` … body … up to the next `###`/`##`/end of file.
_QUESTION_RE = re.compile(r"^###\s+(.+?)\s*$", re.MULTILINE)
_HEADING_RE = re.compile(r"^#{1,3}\s", re.MULTILINE)
_FENCE_RE = re.compile(r"^```.*?^```", re.MULTILINE | re.DOTALL)


def _plain_text(markdown: str) -> str:
    """Reduce a Markdown answer body to the plain prose a search engine shows.

    Tables, code fences, links and emphasis are stripped; the first substantive
    paragraph is what ends up in `acceptedAnswer.text`.
    """
    body = _FENCE_RE.sub(" ", markdown)
    # Drop table rows: they are pipe-delimited and render badly as plain text.
    body = "\n".join(line for line in body.splitlines() if not line.lstrip().startswith("|"))
    # Inline links -> their text.
    body = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", body)
    # Emphasis, inline code, headings.
    body = re.sub(r"[*_`]+", "", body)
    body = _HEADING_RE.sub("", body)
    # Collapse to single spaces.
    return re.sub(r"\s+", " ", body).strip()


def _faq_pairs(markdown: str) -> list[tuple[str, str]]:
    """Every `### Question` on the FAQ page with its answer prose."""
    # (line start, line end, question text) — the answer begins at line end, not
    # at start+len(question), which would leave the tail of the question in it.
    starts = [(m.start(), m.end(), m.group(1)) for m in _QUESTION_RE.finditer(markdown)]
    pairs: list[tuple[str, str]] = []
    for index, (offset, line_end, question) in enumerate(starts):
        end = starts[index + 1][0] if index + 1 < len(starts) else len(markdown)
        # Stop at the next H2 as well, so a section heading does not bleed into
        # the previous answer.
        section = re.search(r"^##\s", markdown[offset:end], re.MULTILINE)
        if section:
            end = offset + section.start()
        answer = _plain_text(markdown[line_end:end])
        # The page writes answers as "**Answer:** ...", which loses its emphasis
        # markers above. Drop the label so acceptedAnswer.text is the answer.
        answer = re.sub(r"^\s*Answer:\s*", "", answer)
        # A schema answer with no prose is worse than no entry: it is a claim
        # with nothing behind it. Drop questions whose body is only a table.
        if len(answer) >= 40:
            pairs.append((question, answer[:1200]))
    return pairs


# ---------------------------------------------------------------------------
# Hooks
# ---------------------------------------------------------------------------


def on_page_markdown(markdown, page, config, files):
    """Parse the FAQ before Markdown rendering, while it is still structured."""
    if page.file.src_path == _FAQ_SRC:
        page.meta["_faq_pairs"] = _faq_pairs(markdown)
    return markdown


def _software_application(config) -> dict:
    site_url = config["site_url"].rstrip("/")
    return {
        "@context": "https://schema.org",
        "@type": "SoftwareApplication",
        "name": config["site_name"],
        "applicationCategory": "DeveloperApplication",
        "operatingSystem": "macOS, Linux",
        "description": config["site_description"],
        "url": site_url + "/",
        "softwareVersion": _VERSION,
        "license": _LICENSE,
        "downloadUrl": "https://www.npmjs.com/package/mobile-automator",
        "installUrl": "https://www.npmjs.com/package/mobile-automator",
        "image": f"{site_url}/assets/og-card.png",
        "author": {"@type": "Organization", "name": config["extra"].get("author", "")},
        "offers": {"@type": "Offer", "price": "0", "priceCurrency": "USD"},
        **({"codeRepository": _REPO_URL} if _REPO_URL else {}),
        **({"keywords": ", ".join(_KEYWORDS)} if _KEYWORDS else {}),
    }


def _faq_page(page, config) -> dict | None:
    pairs = page.meta.get("_faq_pairs") or []
    if not pairs:
        return None
    return {
        "@context": "https://schema.org",
        "@type": "FAQPage",
        "mainEntity": [
            {
                "@type": "Question",
                "name": question,
                "acceptedAnswer": {"@type": "Answer", "text": answer},
            }
            for question, answer in pairs
        ],
    }


def on_files(files, config):
    """Stash the file collection so breadcrumbs can resolve ancestor titles."""
    global _FILES
    _FILES = files
    return files


def _breadcrumbs(page, config) -> dict | None:
    """Home › Section › Page, derived from the URL path.

    Ancestor titles come from the built file collection rather than
    `page.parent`: a parent can be a nav `Section`, which has no `url`, and a
    page's parent chain does not always match its URL path anyway.
    """
    site_url = config["site_url"].rstrip("/")
    parts = [p for p in page.url.strip("/").split("/") if p]
    if not parts:
        return None

    # URL -> title, for every page that has one.
    by_url = {
        "/" + f.url.strip("/") + "/": f.title
        for f in _FILES
        if hasattr(f, "url") and getattr(f, "title", None)
    }

    items = [
        {"@type": "ListItem", "position": 1, "name": "Home", "item": site_url + "/"}
    ]
    # Ancestors: every path segment except the page's own last one.
    for depth in range(1, len(parts)):
        ancestor_url = "/" + "/".join(parts[:depth]) + "/"
        name = by_url.get(ancestor_url)
        if not name:
            # A section with no index page of its own: humanize the segment
            # rather than emit a crumb with no name.
            name = parts[depth - 1].replace("-", " ").title()
        items.append(
            {
                "@type": "ListItem",
                "position": len(items) + 1,
                "name": name,
                "item": site_url + ancestor_url,
            }
        )

    items.append(
        {
            "@type": "ListItem",
            "position": len(items) + 1,
            "name": page.title,
            "item": page.canonical_url,
        }
    )
    return {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": items}


def _tech_article(page, config) -> dict | None:
    if page.file.src_path == "index.md" or page.file.src_path == _FAQ_SRC:
        return None
    article = {
        "@context": "https://schema.org",
        "@type": "TechArticle",
        "headline": page.meta.get("title", page.title),
        "description": page.meta.get("description", config["site_description"]),
        "url": page.canonical_url,
        "mainEntityOfPage": page.canonical_url,
        "author": {"@type": "Organization", "name": config["extra"].get("author", "")},
        "publisher": {
            "@type": "Organization",
            "name": config["site_name"],
            "logo": {
                "@type": "ImageObject",
                "url": config["site_url"].rstrip("/") + "/assets/logo.svg",
            },
        },
        "inLanguage": "en",
    }
    # `git_revision_date_localized` is the rendered <span> the theme displays,
    # so using it put raw HTML in dateModified. The plugin also exposes
    # span-free variants as `<name>_raw_<type>`; `iso_date` is the ISO 8601 one
    # a dateModified field needs.
    modified = page.meta.get("git_revision_date_localized_raw_iso_date")
    if modified:
        article["dateModified"] = str(modified)
    return article


def on_post_page(output, page, config):
    """Inject the page's JSON-LD blocks just before </head>."""
    blocks = [_software_application(config)]

    faq = _faq_page(page, config)
    if faq:
        blocks.append(faq)

    article = _tech_article(page, config)
    if article:
        blocks.append(article)

    crumbs = _breadcrumbs(page, config)
    if crumbs:
        blocks.append(crumbs)

    rendered = "\n".join(
        f'<script type="application/ld+json">{json.dumps(b, ensure_ascii=False, separators=(",", ":"))}</script>'
        for b in blocks
    )
    return output.replace("</head>", rendered + "\n</head>", 1)
