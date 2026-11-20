#!/usr/bin/env bash
# Rolls an image tag out to one environment:
#   1. run database migrations + seed as a one-off Fargate task, abort on failure
#   2. register new task-definition revisions (latest Terraform-managed revision + new image)
#   3. update api, then login, portal and web; wait until all services are stable
# ECS deployment circuit breakers roll a failing service back automatically.
#
# Required env: ENVIRONMENT ECR_REGISTRY ECS_CLUSTER PRIVATE_SUBNET_IDS
#               TASK_SECURITY_GROUP_ID IMAGE_TAG
# Optional env: WEB_IMAGE_TAG (default <IMAGE_TAG>-<ENVIRONMENT>: the website image is
#               built per environment because its public URLs are baked in)
set -euo pipefail

: "${ENVIRONMENT:?}" "${ECR_REGISTRY:?}" "${ECS_CLUSTER:?}" "${PRIVATE_SUBNET_IDS:?}"
: "${TASK_SECURITY_GROUP_ID:?}" "${IMAGE_TAG:?}"
WEB_IMAGE_TAG="${WEB_IMAGE_TAG:-${IMAGE_TAG}-${ENVIRONMENT}}"

prefix="authaas-${ENVIRONMENT}"
tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT

# Registers a new revision of <family> that runs <image>; prints the new ARN.
register() {
  local family="$1" image="$2"
  aws ecs describe-task-definition --task-definition "$family" --include TAGS --output json |
    jq --arg image "$image" '
      .taskDefinition
      | .containerDefinitions[0].image = $image
      | del(.taskDefinitionArn, .revision, .status, .requiresAttributes, .compatibilities,
            .registeredAt, .registeredBy)
    ' >"$tmp"
  # Keep the Environment tag: the deploy role may only act on resources of its environment.
  local tags
  tags="$(aws ecs describe-task-definition --task-definition "$family" --include TAGS --query tags --output json)"
  aws ecs register-task-definition --cli-input-json "file://$tmp" --tags "$tags" \
    --query taskDefinition.taskDefinitionArn --output text
}

image() {
  local tag="$IMAGE_TAG"
  [[ "$1" == web ]] && tag="$WEB_IMAGE_TAG"
  echo "${ECR_REGISTRY}/authaas/$1:${tag}"
}

echo "::group::Migrations"
migrate_td="$(register "${prefix}-migrate" "$(image api)")"
subnets="$(jq -cn --arg s "$PRIVATE_SUBNET_IDS" '$s | split(",")')"
task_arn="$(aws ecs run-task \
  --cluster "$ECS_CLUSTER" \
  --task-definition "$migrate_td" \
  --launch-type FARGATE \
  --started-by "github-deploy" \
  --network-configuration "awsvpcConfiguration={subnets=${subnets},securityGroups=[\"${TASK_SECURITY_GROUP_ID}\"],assignPublicIp=DISABLED}" \
  --query 'tasks[0].taskArn' --output text)"
echo "Migration task: $task_arn"
aws ecs wait tasks-stopped --cluster "$ECS_CLUSTER" --tasks "$task_arn"
exit_code="$(aws ecs describe-tasks --cluster "$ECS_CLUSTER" --tasks "$task_arn" \
  --query 'tasks[0].containers[0].exitCode' --output text)"
if [[ "$exit_code" != "0" ]]; then
  echo "::error::Migration failed (exit code $exit_code). Nothing was rolled out."
  aws logs filter-log-events --log-group-name "/authaas/${ENVIRONMENT}/migrate" \
    --log-stream-name-prefix "migrate/migrate/${task_arn##*/}" --query 'events[].message' --output text || true
  exit 1
fi
echo "::endgroup::"

# The API goes first: migrations must stay backward compatible with the running version
# (expand/contract), see docs/deployment.md.
for service in api login portal web; do
  echo "::group::Deploy $service"
  td="$(register "${prefix}-${service}" "$(image "$service")")"
  aws ecs update-service --cluster "$ECS_CLUSTER" --service "$service" --task-definition "$td" \
    --query 'service.deployments[0].id' --output text
  echo "::endgroup::"
done

echo "Waiting for services to become stable..."
aws ecs wait services-stable --cluster "$ECS_CLUSTER" --services api login portal web
echo "Deployed ${IMAGE_TAG} to ${ENVIRONMENT}."
