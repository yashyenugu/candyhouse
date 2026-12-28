#!/usr/bin/env bash
# Creates the local minikube cluster "candyhouse-scale" if needed, builds the backend images and installs
# everything into it. Safe to run again. See README.md in this folder.
#
#   development/k8s/up.sh
set -euo pipefail

PROFILE=candyhouse-scale
TAG=scale-test
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

if [ -n "$(docker ps --format '{{.Names}}' | grep '^candyhouse-' | grep -v "^$PROFILE\$" || true)" ]; then
  echo "CandyHouse containers are running. Stop the Docker Compose stack first." >&2
  exit 1
fi

if ! minikube -p "$PROFILE" status >/dev/null 2>&1; then
  minikube start -p "$PROFILE" --driver=docker --cpus="${CPUS:-14}" --memory="${MEMORY:-12g}"
fi
minikube -p "$PROFILE" addons enable ingress
minikube -p "$PROFILE" addons enable metrics-server

context="$(kubectl config current-context)"
if [ "$context" != "$PROFILE" ]; then
  echo "kubectl points at \"$context\", not \"$PROFILE\". Stopping." >&2
  exit 1
fi
kube() { kubectl --context "$PROFILE" "$@"; }

# The autoscaler needs CPU readings, and minikube takes them once a minute: too slow to add a pod before a
# fast rise in traffic takes the only one down. Read every 15 s, the metrics-server default.
args="$(kube -n kube-system get deployment metrics-server -o jsonpath='{.spec.template.spec.containers[0].args}')"
kube -n kube-system patch deployment metrics-server --type=json \
  -p "[{\"op\":\"replace\",\"path\":\"/spec/template/spec/containers/0/args\",\"value\":${args/metric-resolution=60s/metric-resolution=15s}}]"
kube -n kube-system rollout status deployment/metrics-server --timeout=5m

for service in user-service product-service order-service; do
  docker build -t "yashyenugu/$service:$TAG" "$service"
  minikube -p "$PROFILE" image load --overwrite=true "yashyenugu/$service:$TAG"
done

kube apply -f development/k8s/test-secrets.yaml
kube create configmap fake-stripe --from-file=development/smoke/fake-stripe.js --dry-run=client -o yaml | kube apply -f -
kube apply -f development/k8s/infra.yaml
for deployment in candyhouse-mongodb candyhouse-redis fake-stripe; do
  kube rollout status "deployment/$deployment" --timeout=5m
done

kube -n ingress-nginx rollout status deployment/ingress-nginx-controller --timeout=5m
upgrade=false
helm --kube-context "$PROFILE" status candyhouse >/dev/null 2>&1 && upgrade=true
helm --kube-context "$PROFILE" upgrade --install candyhouse helm-chart -f helm-chart/values-local-scale.yaml --wait --timeout 10m
# The image tag does not change between builds, so pods must be replaced to pick up a new one.
if $upgrade; then
  kube rollout restart deployment/user-service deployment/product-service deployment/order-service
fi
for deployment in candyhouse-kafka user-service product-service order-service; do
  kube rollout status "deployment/$deployment" --timeout=5m
done
kube get pods
