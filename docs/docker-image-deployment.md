# Docker Image Deployment

This guide describes the Docker Hub and private-Jenkins deployment path for the interactive Jarvis application. The static project website has a separate lifecycle; see [Website Publishing](website-publishing.md).

## Deployment flow

1. A pull request targeting `main` runs the existing Node CI checks: typecheck, tests, and application build.
2. A push to `main` runs Node CI again after merge.
3. The same `.github/workflows/ci.yml` run logs in to Docker Hub and builds/pushes the image as its final steps, but only for a push to `main`. These steps are reached only if typecheck, tests, and application build all succeed.
4. The image is published as `ikoyski/jarvis-command:sha-<40-character-sha>`. A convenience `latest` tag is also published.
5. Jenkins polls the latest push-triggered `Node CI` run every five minutes. Since image publishing is part of that same run, an overall successful conclusion proves the matching image push step also succeeded. Jenkins never deploys `latest`.
6. Jenkins connects over the private LAN to the application host and deploys the exact SHA-tagged image.

GitHub Actions does not call Jenkins. Jenkins does not need a public URL, inbound webhook, or public firewall rule. It needs outbound HTTPS access to GitHub and SSH access to the application host.

## Docker Hub setup

Create the Docker Hub repository first. Choose whether it should be public or private; the deployment flow supports either.

In the GitHub repository, open **Settings → Secrets and variables → Actions → Repository secrets**. Reuse the existing secrets already used by your other Docker Hub publishing repositories:

| Name | Value |
| --- | --- |
| `DOCKER_USERNAME` | Docker Hub username / namespace |
| `DOCKER_PASSWORD` | Docker Hub access token with permission to push to this repository |

The workflow publishes to `ikoyski/jarvis-command`, matching the image namespace used by your existing Kanban MCP workflow; no additional Docker Hub image-name variable is required. `DOCKER_PASSWORD` should be a Docker Hub access token, not your account password. The workflow uses it only for registry authentication; it is not passed as a Docker build argument or copied into the image.

## Jenkins setup

Install or enable these Jenkins capabilities:

- Pipeline.
- Credentials Binding.
- SSH Agent plugin.

Create these Jenkins credentials:

| Credential ID | Type | Purpose |
| --- | --- | --- |
| `jarvis-util-pve-ssh` | SSH Username with private key | SSH from the Jenkins agent to the Jarvis application host |
| `jarvis-dockerhub-pull` | Username with password | Docker Hub username and a read-only access token for pulling the image |

Set these Jenkins global environment variables (Manage Jenkins → System → Global properties), or define equivalent job-level environment values:

| Variable | Example / meaning |
| --- | --- |
| `JARVIS_DEPLOY_HOST` | LAN hostname or IP of the Jarvis application host |
| `JARVIS_DEPLOY_USER` | SSH account that can run Docker and read the private `.env` file |
| `JARVIS_DEPLOY_DIR` | Absolute path to the existing Jarvis deployment directory containing the private `.env` file |

The image name is set in the Jenkinsfile as `ikoyski/jarvis-command` to match the Docker Hub namespace used by your Kanban MCP workflow.

The Docker Hub pull credential's username must match `ikoyski`. Give that token read-only access if the Docker Hub repository is private.

Add the application host's SSH host key to the Jenkins agent's `known_hosts` file. Verify the fingerprint through a trusted channel before adding it. The Jenkinsfile deliberately uses `StrictHostKeyChecking=yes`; do not replace it with disabled host-key checking.

Create a Jenkins **Pipeline** job configured as **Pipeline script from SCM**:

- Repository: `https://github.com/ikoyski/Jarvis-Command.git`
- Branch: `*/main`
- Script path: `Jenkinsfile`

The Jenkinsfile schedules polling every five minutes. It checks the latest push-triggered `ci.yml` run on `main`; the image build/push steps are part of that same run. Do not configure a GitHub webhook to Jenkins and do not expose Jenkins publicly.

The Jenkins agent needs `curl` and SSH client tools. The application host needs Docker Compose v2, `curl`, and the existing private deployment `.env` file.

## Application host behavior

The pipeline targets the host where the interactive Jarvis application already runs, not the host serving the static project website.

The deployment script fetches the Compose file from the exact commit being deployed, while using the existing deployment directory and its private `.env` file for configuration. This avoids requiring Jenkins to copy secrets or reset the host's Git checkout.

Only `jarvis-command` is pulled and recreated. The Playwright worker is not restarted. The named `jarvis_data` volume is preserved, so MCP registry data, OAuth state, and Scheduler persistence remain on the application host.

The Compose health check requests `/login` from the application inside the container. If the new container does not become healthy, the deployment script attempts to restore the previously running image. A failed deployment remains visible as a failed Jenkins build.

## Image contents and secrets

The Docker build context excludes local `.env` files, Git metadata, persistent data directories, common key/certificate files, database files, and local backup/secret directories. The image build does not receive runtime credentials as build arguments.

Runtime secrets remain in the private `.env` file on the application host and are injected by Docker Compose when the container starts. The `jarvis_data` volume is also mounted at runtime, not copied into the image.

Never commit real credentials to tracked source files. The Docker image contains the application code and build output; anyone who can pull it can inspect its contents. Keep the Docker Hub repository private when source-code distribution should also be restricted.

## Manual local build remains supported

The Compose file retains its build context and defaults to the local tag `jarvis-command:local`. Existing local workflows continue to work:

```sh
docker compose up -d --build
```

For an explicit image deployment, set `JARVIS_IMAGE` to a SHA-tagged image, pull it, and run Compose without building:

```sh
JARVIS_IMAGE=ikoyski/jarvis-command:sha-<commit-sha> docker compose pull jarvis-command
JARVIS_IMAGE=ikoyski/jarvis-command:sha-<commit-sha> docker compose up -d --no-build --no-deps jarvis-command
```

Do not use `latest` as the production deployment identifier. Use the full SHA tag from the successful image-publishing run.
