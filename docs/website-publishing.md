# GitHub Pages site

The public Jarvis Command project site is published at:

https://pages.ikoyski.top/Jarvis-Command/

The site is a static HTML showcase served from the repository's `docs/` directory by GitHub Pages.

## Publishing

GitHub Pages is configured to use **GitHub Actions** as its build and deployment source. The `Deploy GitHub Pages` workflow publishes when changes to `docs/**` or the workflow itself reach `main`, and it can also be run manually from **Actions → Deploy GitHub Pages → Run workflow**.

Pull requests do not publish the site. Merge changes to `main` to trigger deployment.

## How it works

- `docs/index.html` is the standalone landing page.
- `.github/workflows/pages.yml` uploads the `docs/` directory as a Pages artifact and deploys it.
- The root `index.html` remains the Vite application entry point and is not used by the Pages deployment.
- The landing page links to GitHub-rendered Markdown documentation and the repository. It does not embed private services, homelab addresses, or application credentials.

## Local preview

From the repository root:

```bash
python3 -m http.server 8000 --directory docs
```

Then open `http://localhost:8000`.
