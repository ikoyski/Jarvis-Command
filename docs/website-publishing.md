# GitHub Pages site

The public Jarvis Command project site is a static HTML showcase published from the repository's \`docs/\` directory.

## One-time repository setup

After merging the site and workflow:

1. Open the repository's **Settings → Pages**.
2. Under **Build and deployment**, set **Source** to **GitHub Actions**.
3. The \`Deploy GitHub Pages\` workflow will publish the site on the next push to \`main\` that changes \`docs/**\`, or when run manually from **Actions → Deploy GitHub Pages → Run workflow**.

The expected project URL is:

\`https://ikoyski.github.io/Jarvis-Command/\`

## How it works

- \`docs/index.html\` is the standalone landing page.
- \`.github/workflows/pages.yml\` uploads the \`docs/\` directory as a Pages artifact and deploys it.
- The workflow deploys only from \`main\`; pull requests run normal CI but do not publish the site.
- The root \`index.html\` remains the Vite application entry point and is not used by the Pages deployment.
- The landing page links to the GitHub-rendered Markdown documentation and the repository. It does not embed private services, homelab addresses, or application credentials.

## Local preview

From the repository root:

\`\`\`bash
python3 -m http.server 8000 --directory docs
\`\`\`

Then open \`http://localhost:8000\`.
