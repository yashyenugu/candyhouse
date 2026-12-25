#!/usr/bin/env bash
# Runs scripts/smoke-test.ts against the cluster, through the ingress controller.
#
#   cd scripts && yarn install && cd .. && development/k8s/smoke.sh
set -euo pipefail

PROFILE=candyhouse-scale
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
INGRESS_PORT="${INGRESS_PORT:-18080}"
STRIPE_PORT="${STRIPE_PORT:-18111}"

context="$(kubectl config current-context)"
if [ "$context" != "$PROFILE" ]; then
  echo "kubectl points at \"$context\", not \"$PROFILE\". Stopping." >&2
  exit 1
fi

kubectl --context "$PROFILE" -n ingress-nginx port-forward svc/ingress-nginx-controller "$INGRESS_PORT:80" >/dev/null &
ingress=$!
kubectl --context "$PROFILE" port-forward svc/fake-stripe "$STRIPE_PORT:12111" >/dev/null &
stripe=$!
trap 'kill $ingress $stripe 2>/dev/null || true' EXIT

export USER_URL="http://localhost:$INGRESS_PORT/user-service"
export PRODUCT_URL="http://localhost:$INGRESS_PORT/product-service"
export ORDER_URL="http://localhost:$INGRESS_PORT/order-service"
export SMOKE_STRIPE_URL="http://localhost:$STRIPE_PORT"
export SMOKE_SKIP_UI=1
export SMOKE_SEED_COMMAND="kubectl --context $PROFILE exec deployment/user-service -- env ADMIN_EMAIL=\"\$ADMIN_EMAIL\" ADMIN_PASSWORD=\"\$ADMIN_PASSWORD\" ADMIN_NAME=\"\$ADMIN_NAME\" yarn -s seed:admin"

cd "$ROOT/scripts"
yarn -s smoke
