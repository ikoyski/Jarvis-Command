pipeline {
  agent any

  // Jenkins stays private. It polls GitHub over HTTPS instead of receiving webhooks.
  triggers {
    cron('H/5 * * * *')
  }

  options {
    disableConcurrentBuilds()
    timestamps()
    buildDiscarder(logRotator(numToKeepStr: '20'))
  }

  environment {
    JARVIS_GH_REPOSITORY = 'ikoyski/Jarvis-Command'
  }

  stages {
    stage('Checkout deployment scripts') {
      steps {
        checkout scm
      }
    }

    stage('Find latest successful image build') {
      steps {
        script {
          if (!env.JARVIS_DOCKER_IMAGE) {
            error('Set the Jenkins global environment variable JARVIS_DOCKER_IMAGE to the Docker Hub namespace/repository.')
          }

          def apiUrl = "https://api.github.com/repos/${env.JARVIS_GH_REPOSITORY}/actions/workflows/docker-publish.yml/runs?branch=main&per_page=20"
          def response = sh(
            script: "curl --fail --silent --show-error --retry 3 '${apiUrl}'",
            returnStdout: true
          ).trim()
          def payload = new groovy.json.JsonSlurperClassic().parseText(response)
          def latestRun = (payload.workflow_runs ?: []).find {
            it.event == 'workflow_run' && it.head_branch == 'main'
          }

          if (!latestRun || latestRun.status != 'completed' || latestRun.conclusion != 'success') {
            env.JARVIS_SKIP_DEPLOY = 'true'
            currentBuild.description = 'No new successful Docker image is ready'
            echo 'The newest Docker image workflow is not successful yet. Production remains unchanged.'
          } else {
            env.JARVIS_TARGET_SHA = latestRun.head_sha as String
            if (!(env.JARVIS_TARGET_SHA ==~ /^[0-9a-f]{40}$/)) {
              error('GitHub returned an invalid commit SHA for the published image.')
            }
            env.JARVIS_TARGET_IMAGE = "${env.JARVIS_DOCKER_IMAGE}:sha-${env.JARVIS_TARGET_SHA}"
            env.JARVIS_SKIP_DEPLOY = 'false'
            currentBuild.description = "Deploy ${env.JARVIS_TARGET_SHA.take(12)}"
            echo "Successful image found for main commit ${env.JARVIS_TARGET_SHA}."
          }
        }
      }
    }

    stage('Deploy to util-pve') {
      when {
        expression { env.JARVIS_SKIP_DEPLOY != 'true' }
      }
      steps {
        script {
          ['JARVIS_DEPLOY_HOST', 'JARVIS_DEPLOY_USER', 'JARVIS_DEPLOY_DIR'].each { name ->
            if (!env[name]) {
              error("Set the Jenkins global environment variable ${name}.")
            }
          }

          if (!(env.JARVIS_DEPLOY_HOST ==~ /^[A-Za-z0-9.-]+$/)) {
            error('JARVIS_DEPLOY_HOST must be a hostname or IP address without shell characters.')
          }
          if (!(env.JARVIS_DEPLOY_USER ==~ /^[A-Za-z_][A-Za-z0-9_-]*$/)) {
            error('JARVIS_DEPLOY_USER contains unsupported characters.')
          }
          if (!env.JARVIS_DEPLOY_DIR.startsWith('/') || env.JARVIS_DEPLOY_DIR.contains('..') ||
              !(env.JARVIS_DEPLOY_DIR ==~ /^[A-Za-z0-9._/-]+$/)) {
            error('JARVIS_DEPLOY_DIR must be a simple absolute path without spaces or parent-directory segments.')
          }
          if (!(env.JARVIS_DOCKER_IMAGE ==~ /^[a-z0-9]+([._-][a-z0-9]+)*\/[a-z0-9]+([._-][a-z0-9]+)*$/)) {
            error('JARVIS_DOCKER_IMAGE must be a Docker Hub namespace/repository such as account/jarvis-command.')
          }

          env.REMOTE_DOCKER_CONFIG = "/tmp/jarvis-docker-${env.BUILD_TAG.replaceAll('[^A-Za-z0-9_.-]', '-')}"
          def remote = "${env.JARVIS_DEPLOY_USER}@${env.JARVIS_DEPLOY_HOST}"

          sshagent(credentials: ['jarvis-util-pve-ssh']) {
            try {
              withCredentials([usernamePassword(
                credentialsId: 'jarvis-dockerhub-pull',
                usernameVariable: 'DOCKERHUB_USERNAME',
                passwordVariable: 'DOCKERHUB_TOKEN'
              )]) {
                if (env.JARVIS_DOCKER_IMAGE.split('/')[0] != env.DOCKERHUB_USERNAME) {
                  error('The Docker Hub pull credential username must match the namespace in JARVIS_DOCKER_IMAGE.')
                }

                sh '''
                  set -eu
                  set +x
                  REMOTE="${JARVIS_DEPLOY_USER}@${JARVIS_DEPLOY_HOST}"

                  ssh -o BatchMode=yes -o StrictHostKeyChecking=yes "$REMOTE" \
                    "umask 077 && mkdir -m 700 -p '$REMOTE_DOCKER_CONFIG'"

                  printf '%s' "$DOCKERHUB_TOKEN" |
                    ssh -o BatchMode=yes -o StrictHostKeyChecking=yes "$REMOTE" \
                      "DOCKER_CONFIG='$REMOTE_DOCKER_CONFIG' docker login --username '$DOCKERHUB_USERNAME' --password-stdin"

                  ssh -o BatchMode=yes -o StrictHostKeyChecking=yes "$REMOTE" \
                    "DOCKER_CONFIG='$REMOTE_DOCKER_CONFIG' bash -s -- '$JARVIS_DEPLOY_DIR' '$JARVIS_TARGET_IMAGE' '$JARVIS_TARGET_SHA' '$REMOTE_DOCKER_CONFIG' '$JARVIS_GH_REPOSITORY'" \
                    < scripts/deploy-jarvis-image.sh
                '''
              }
            } finally {
              sh(
                returnStatus: true,
                script: '''
                  set +x
                  ssh -o BatchMode=yes -o StrictHostKeyChecking=yes \
                    "${JARVIS_DEPLOY_USER}@${JARVIS_DEPLOY_HOST}" \
                    "rm -rf -- '$REMOTE_DOCKER_CONFIG'"
                '''
              )
            }
          }
        }
      }
    }
  }
}
