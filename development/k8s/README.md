# CandyHouse on a local Kubernetes cluster

A test setup on minikube: the backend services and Kafka from [helm-chart](../../helm-chart), with a
single-node MongoDB, one Redis, a stand-in Stripe and made-up Secrets from this folder. The store UI is not
run, because its service addresses point at `localhost`. Nothing here is fit for a real deployment.

## Install

```bash
brew install minikube kubectl helm
```

Give Docker Desktop at least 14 GB of memory, stop any CandyHouse Compose stack, then run:

```bash
development/k8s/up.sh
```

It creates the minikube profile `candyhouse-scale` (14 CPUs and 12 GB; override with `CPUS` and `MEMORY`),
builds the three backend images as `scale-test`, loads them into the cluster and installs everything. Run
it again after changing code.

## Check

```bash
cd scripts && yarn install && cd ..
```

```bash
development/k8s/smoke.sh
```

```bash
kubectl --context candyhouse-scale top pods
```

## Remove

```bash
minikube delete -p candyhouse-scale
```
