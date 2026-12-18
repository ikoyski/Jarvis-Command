# Website Publishing

The Jarvis Command public project website is a static site. Its source is maintained in this repository under `docs/`.

- Public URL: https://pages.ikoyski.top/Jarvis-Command/
- Privacy Policy: https://pages.ikoyski.top/Jarvis-Command/privacy/ (`docs/privacy/index.html`)
- Terms of Service: https://pages.ikoyski.top/Jarvis-Command/terms/ (`docs/terms/index.html`)
- Source: `docs/index.html` and supporting assets in `docs/`
- Production serving path: the shared Pages document root on the homelab's prod-pve Caddy host
- Production directory: private host-local `pve/prod-pve/pages/Jarvis-Command/`
- Infrastructure owner: private repository `ikoyski/myhomelab`, under `pve/prod-pve/`

The interactive Jarvis application is a separate deployment. It runs on the homelab utility host; this document describes only the public static project site and documentation.

## Production hosting model

The live static site is served by the resident Caddy on prod-pve:

1. Caddy's `pages.ikoyski.top` site uses the document root `/srv/pages`.
2. The host's `pve/prod-pve/pages/` directory is mounted read-only into Caddy at `/srv/pages`.
3. Jarvis's website is served from the `Jarvis-Command/` subdirectory.
4. The public hostname is routed through the dedicated Pages ingress defined by the private homelab deployment repository.

The `pages/` directory is deliberately host-local and ignored by the infrastructure Git repository. A commit to this repository does not, by itself, copy the new site files to prod-pve. The deployment copy and the application source are separate lifecycle steps.

The current static-site paths share one root and must remain isolated:

- `/Jarvis-Command/`
- `/kanban/`
- `/draftbench/`
- `/ipon/`

Never replace the entire Pages root when deploying Jarvis. Update only the Jarvis subdirectory, preserve sibling sites, and copy only static files intended for publication. Never copy Git metadata, tests, contributor instructions, environment files, private config or secrets into the web root.

## GitHub Pages workflow: artifact versus live hosting

The repository still contains `.github/workflows/pages.yml`. It runs on documentation changes and can be invoked manually. It renders PNG assets from the SVG sources, uploads a `github-pages` artifact and invokes GitHub's Pages deployment action.

That workflow does **not** synchronize files to prod-pve's host-local `pages/Jarvis-Command/` directory. A successful workflow or artifact deployment is not proof that the live prod-pve copy is current. Treat prod-pve Caddy as the production serving path documented above. The GitHub Pages workflow is retained for now; do not change DNS, disable Pages or remove the workflow as part of a content-only update without a separate review of the existing public route.

## Deploying the static site to prod-pve

Run this from a shell on prod-pve. It downloads only the `docs/` subtree, copies it into the Jarvis-specific directory, then generates the same PNG assets produced by the GitHub Actions workflow.

```bash
cd ~/myhomelab/pve/prod-pve

TMP=$(mktemp -d)
git clone --depth 1 --filter=blob:none --sparse \
  https://github.com/ikoyski/Jarvis-Command.git \
  "$TMP/Jarvis-Command"
git -C "$TMP/Jarvis-Command" sparse-checkout set docs

DEST="$PWD/pages/Jarvis-Command"
mkdir -p "$DEST"
cp -a "$TMP/Jarvis-Command/docs/." "$DEST/"

if ! command -v rsvg-convert >/dev/null 2>&1; then
  sudo apt-get update
  sudo apt-get install -y librsvg2-bin
fi

cd "$DEST"
rsvg-convert --format=png --width=1200 --height=630 \
  --output=og-image-v2.png og-image.svg
rsvg-convert --format=png --width=32 --height=32 \
  --output=favicon-32x32.png favicon.svg
rsvg-convert --format=png --width=180 --height=180 \
  --output=apple-touch-icon.png apple-touch-icon.svg
rsvg-convert --format=png --width=192 --height=192 \
  --output=icon-192.png apple-touch-icon.svg

cd ~/myhomelab/pve/prod-pve
rm -rf "$TMP"
```

The production host does not need `rsync` for this procedure. The above copy deliberately does not delete the Pages root or sibling site directories. Review the destination before any future cleanup of obsolete files.

## Verification

Check local Caddy first, then the public URL:

```bash
curl -sS -o /dev/null -w "Local Caddy: HTTP %{http_code}\n" \
  --resolve pages.ikoyski.top:443:127.0.0.1 \
  https://pages.ikoyski.top/Jarvis-Command/

curl -sS -o /dev/null -w "Public URL: HTTP %{http_code}\n" \
  https://pages.ikoyski.top/Jarvis-Command/
```

HTTP 200 confirms the requested path returned content. It does not verify every image, link, mobile layout or every other static site. Open the page in a browser and check the icons/social preview, the guide links and responsive behavior as part of a content release.

**Last operator-confirmed deployment:** 2026-12-15. The operator reported HTTP 200 from both the local Caddy and public URL checks after copying `docs/` to prod-pve and generating the PNG assets. This is a dated result, not a guarantee of current availability.

## Editing the public site

`docs/index.html` is a self-contained static page. Keep the site dependency-light: do not require a Node build, a CDN framework, runtime API credentials or a JavaScript application server to render its content.

When editing:

- Keep page metadata, canonical URL, Open Graph and Twitter metadata aligned with the public Pages URL.
- Reuse the existing favicon, touch icon, manifest and social-preview assets unless their design is intentionally changed.
- Use semantic landmarks, meaningful link text, visible focus styles, responsive layouts and a reduced-motion path.
- Do not advertise features that are not implemented or imply optional integrations ship preconfigured.
- Use repository-hosted documentation links for Markdown guides.
- Check relative asset references and internal anchor links before merging.
- Keep the docs' claims aligned with the current code and operational guides.

## Local preview

From the repository root:

```sh
python3 -m http.server 8080 --directory docs
```

Open http://localhost:8080. This is a static preview only; it does not run the Jarvis application.

## Release checklist

1. Preview the page at desktop and narrow mobile widths.
2. Check keyboard navigation and reduced-motion behavior.
3. Verify GitHub links, anchor links, icons, canonical URL and social preview.
4. Compare all marketed capabilities with current code and user/operations guides.
5. Merge the documentation change through the normal review process.
6. Deploy the reviewed `docs/` output to the Jarvis-specific prod-pve Pages directory.
7. Confirm local Caddy and public URL responses and perform a browser check.
8. Record the deployment date and exact verification result.

A merged documentation change, a successful GitHub Actions artifact build and a successful prod-pve content deployment are three different events.
