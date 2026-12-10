# GitHub Pages site

The public Jarvis Command project site is published at:

https://pages.ikoyski.top/Jarvis-Command/

The site is a static HTML showcase served from the repository's `docs/` directory by GitHub Pages.

## Publishing

GitHub Pages is configured to use **GitHub Actions** as its build and deployment source. The `Deploy GitHub Pages` workflow publishes when changes to `docs/**` or the workflow itself reach `main`, and it can also be run manually from **Actions → Deploy GitHub Pages → Run workflow**.

Pull requests do not publish the site. Merge changes to `main` to trigger deployment.

## How it works

- `docs/index.html` is the standalone landing page, with canonical URL, Open Graph, Twitter Card, and SoftwareApplication metadata.
- `docs/favicon.svg` and `docs/apple-touch-icon.svg` are the source brand icons; `docs/og-image.svg` is the 1200×630 social-preview source.
- `.github/workflows/pages.yml` uses `librsvg2-bin` to generate the versioned `og-image-v2.png` social preview, browser favicon, Apple touch icon, and app icon before uploading the `docs/` artifact.
- The root `index.html` remains the Vite application entry point and is not used by the Pages deployment.
- Link-preview crawlers receive an absolute PNG at `og:image` plus large-image Twitter Card metadata. The versioned image is generated from `og-image.svg` and deployed as `og-image-v2.png`, giving crawlers a fresh image URL without changing the artwork.
- The landing page links to GitHub-rendered Markdown documentation and the repository. It does not embed private services, homelab addresses, or application credentials.

## Local preview

From the repository root:

```bash
python3 -m http.server 8000 --directory docs
```

Then open `http://localhost:8000`.
