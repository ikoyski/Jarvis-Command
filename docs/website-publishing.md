# Website Publishing

The Jarvis Command public project website is a static site hosted with GitHub Pages.

- Public URL: https://pages.ikoyski.top/Jarvis-Command/
- Source: `docs/index.html` and supporting assets in `docs/`
- Workflow: `.github/workflows/pages.yml`
- Publishing branch: `main`

## How publishing works

The Pages workflow runs on pushes to `main` when files under `docs/**` or `.github/workflows/pages.yml` change, and it can also be started manually.

The workflow:

1. Checks out the repository.
2. Configures GitHub Pages.
3. Uses `rsvg-convert` to render the social preview and PNG icon assets from the committed SVG sources.
4. Uploads the complete `docs/` directory as the Pages artifact.
5. Deploys that artifact to GitHub Pages.

The `docs/` directory contains both `index.html` and Markdown documentation. GitHub Pages serves the Markdown files as static files; documentation navigation links to GitHub's rendered Markdown views so visitors can read the guides without a separate site generator.

The repository includes `.nojekyll`, so the published directory is served without the Jekyll build step.

## Editing the public site

`docs/index.html` is a self-contained static page. Keep the site dependency-light: do not require a Node build, a CDN framework, runtime API credentials, or a JavaScript server to render its content.

When editing:

- Keep page metadata, canonical URL, Open Graph, and Twitter metadata aligned with the public Pages URL.
- Reuse the existing favicon, touch icon, manifest, and social-preview assets unless their design is intentionally changed.
- Use semantic landmarks, meaningful link text, visible focus styles, responsive layouts, and a reduced-motion path.
- Do not advertise features that are not implemented or imply that optional integrations ship preconfigured.
- Use repository-hosted documentation links for Markdown guides.
- Check all relative asset references and internal anchor links before merging.

## Local preview

From the repository root, use any static-file server, for example:

```sh
python3 -m http.server 8080 --directory docs
```

Open http://localhost:8080. This is a static preview only; it does not run the Jarvis application.

## Release checklist

1. Preview the page at desktop and narrow mobile widths.
2. Check keyboard navigation and reduced-motion behavior.
3. Verify the GitHub links, anchor links, icons, canonical URL, and social preview.
4. Compare all marketed capabilities with the current code and the user/operations guides.
5. Push the change to `main` through the normal review process.
6. Confirm the GitHub Pages workflow completed and the public site reflects the deployed commit.

A merged documentation PR triggers publishing; a successful Pages deployment is a separate check from repository CI.