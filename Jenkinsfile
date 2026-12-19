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

          def ciUrl = "https://api.github.com/repos/${env.JARVIS_GH_REPOSITORY}/actions/workflows/ci.yml/runs?branch=main&event=push&per_page=1"
          def ciResponse = sh(
            script: "curl --fail --silent --show-error --retry 3 '${ciUrl}'",
            returnStdout: true
          ).trim()
          def ciPayload = new groovy.json.JsonSlurperClassic().parseText(ciResponse)
          def latestCiRun = (ciPayload.workflow_runs ?: []).find {
            it.event == 'push' && it.head_branch == 'main'
          }

          if (!latestCiRun || latestCiRun.status != 'completed' || latestCiRun.conclusion != 'success') {
            env.JARVIS_SKIP_DEPLOY = 'true'
            currentBuild.description = 'Latest main CI run is not successful'
            echo 'The latest push to main has not passed CI. Production remains unchanged.'
          } else {
            def imageUrl = "https://api.github.com/repos/${env.JARVIS_GH_REPOSITORY}/actions/workflows/docker-publish.yml/runs?branch=main&per_page=20"
            def imageResponse = sh(
              script: "curl --fail --silent --show-error --retry 3 '${imageUrl}'",
              returnStdout: true
            ).trim()
            def imagePayload = new groovy.json.JsonSlurperClassic().parseText(imageResponse)
            def matchingImageRun = (imagePayload.workflow_runs ?: []).find {
              it.event == 'workflow_run' && it.head_branch == 'main' && it.head_sha == latestCiRun.head_sha
            }

            if (!matchingImageRun || matchingImageRun.status != 'completed' || matchingImageRun.conclusion != 'success') {
              env.JARVIS_SKIP_DEPLOY = 'true'
              currentBuild.description = 'Image publish is not complete for latest main commit'
              echo 'CI passed, but the matching Docker image publish has not completed successfully. Production remains unchanged.'
            } else {
              env.JARVIS_TARGET_SHA = latestCiRun.head_sha as String
              if (!(env.JARVIS_TARGET_SHA ==~ /^[0-9a-f]{40}$/)) {
                error('GitHub returned an invalid commit SHA for the published image.')
              }
              env.JARVIS_TARGET_IMAGE = "${env.JARVIS_DOCKER_IMAGE}:sha-${env.JARVIS_TARGET_SHA}"
              env.JARVIS_SKIP_DEPLOY = 'false'
              currentBuild.description = "Deploy ${env.JARVIS_TARGET_SHA.take(12)}"
              echo "CI and image publishing succeeded for main commit ${env.JARVIS_TARGET_SHA}."
            }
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
          sshagent(credentials: ['jarvis-util-pve-ssh']) {
            try {
              withCredentials([usernamePassword(
                credentialsId: 'jarvis-dockerhub-pull',
                usernameVariable: 'DOCKERHUB_USERNAME',
                passwordVariable: 'DOCKERHUB_TOKEN'
              )]) {
                if (!(env.DOCKERHUB_USERNAME ==~ /^[a-z0-9][a-z0-9_.-]*$/)) {
                  error('The Docker Hub credential username is invalid.')
                }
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
