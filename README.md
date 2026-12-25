# 🍭 CandyHouse - Microservices E-Commerce Platform

> **An e-commerce application built with microservices architecture, event-driven design, and cloud-native deployment patterns.**

[![Architecture](https://img.shields.io/badge/Architecture-Microservices-blue)](#️-system-architecture)
[![Deployment](https://img.shields.io/badge/Deployment-Kubernetes-green)](#-deployment-with-helm)
[![TypeScript](https://img.shields.io/badge/TypeScript-100%25-blue)](https://www.typescriptlang.org/)
[![License](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

**CandyHouse** is a Fulfilled-by-CandyHouse marketplace: vendors list candies and send stock to CandyHouse's warehouse, an administrator receives each shipment, and customers buy from that stock and are refunded if they cancel before packing. It is four services (users, products, orders, and a Next.js store) that each own their database and talk over Kafka and HTTP. order-service owns stock, so an order, the stock it takes and the event announcing it commit in one transaction.

## 📊 Results

Measured on one laptop (Apple M5 Pro, 18 cores) running the whole stack, with a stand-in for Stripe. Method, full tables and commands: [docs/results](./docs/results/README.md).

| What | Result |
|---|---|
| 50 buyers, 1 unit left | 1 order, 49 told it is sold out and refunded, no oversell |
| 50 simultaneous requests for an uncached candy | 1 database read (was 50) |
| Price shown after a vendor changes it | the new one at once (was the old one, cached for an hour) |
| Deep page of 200,000 orders (after 190,000 rows) | under 1 ms with index and cursor (37 ms with index and page number, 161 ms with neither) |
| Browsing, 200 virtual shoppers | 560 requests/s, p95 155 ms, 0% failed |
| Checkout, 50 virtual customers | 34 orders/s, confirm p95 50 ms, 0% failed |
| Stock in the store during that checkout load | 2.4 s behind at p50, 2.8 s at p95 (was 17 s and 32 s before the outbox relay was fixed) |

**Architecture:** [diagram](#️-system-architecture) · [decision records](./docs/decisions) · conventions and service boundaries in [AGENTS.md](./AGENTS.md)

## ✅ Proof you can run yourself

You need Docker, Node 20 and yarn. Start the whole stack with the stand-in Stripe, then install the scripts:

```bash
docker compose -f development/docker-compose.full.yml -f development/docker-compose.smoke.yml up -d --build
```

```bash
cd scripts && yarn install
```

Then, in `scripts/`. Rate limiting is on, so a script run soon after another may say it is waiting and pause for up to a minute.

1. **One command, whole flow.** Sign-up, shipment, checkout, webhook and refund through the real services:
   ```bash
   yarn smoke
   ```
2. **Concurrency.** 50 paid checkouts for the last unit; exactly one becomes an order and the rest are refunded:
   ```bash
   node load/race-last-unit.js
   ```
3. **Retry.** The same `POST /order/confirm` sent twice with `curl` gives one order:
   ```bash
   yarn demo:retry
   ```
4. **Failure.** order-service is killed after the order commits and before its event is published; after a restart the event is applied once:
   ```bash
   ./demo/kill-order-service-mid-checkout.sh
   ```
5. **Ledger.** For every candy, the stock ledger adds up to the count on hand:
   ```bash
   yarn verify-ledger
   ```
6. **Cache.** Database reads under simultaneous misses, and freshness after a price change:
   ```bash
   yarn bench:cache
   ```
7. **Load.** Needs [k6](https://k6.io), and rate limiting switched off first: see [how to run the load tests](./docs/results/README.md#running-the-load-tests). Then, from the repository root:
   ```bash
   k6 run scripts/load/checkout.js
   ```

## 🏗️ System Architecture

```mermaid
flowchart TD
  UI["store-ui<br/>Next.js"]
  US["user-service<br/>accounts, sign-in"]
  PS["product-service<br/>catalog, copy of stock"]
  OS["order-service<br/>stock, orders, payments"]
  K{{"Kafka"}}
  R[("Redis")]
  ST["Stripe"]
  CL["Cloudinary"]

  UI -->|HTTP| US
  UI -->|HTTP| PS
  UI -->|HTTP| OS

  US --- UDB[("users DB")]
  PS --- PDB[("products DB")]
  OS --- ODB[("orders DB<br/>stock ledger, outbox")]

  US -->|user| K
  PS -->|candy| K
  OS -->|inventory.changed| K
  K -->|user, inventory.changed| PS
  K -->|user, candy| OS

  PS ---|product cache| R
  US ---|rate limits| R
  OS ---|rate limits| R
  OS <-->|payments, webhooks| ST
  UI -->|photo upload| CL
```

### 🚢 Kubernetes Cluster Overview

![Kubernetes Orchestration](./screenshots/kubernetes.png)

*Kubernetes deployment with pods, ingress routing and autoscaling configuration*

### 🎯 How the services fit together

| Service | Port locally | Owns | Publishes | Consumes |
|---|---|---|---|---|
| user-service | 4000 | accounts, sign-in, refresh tokens | `user` | |
| product-service | 4001 | catalog, image upload, product cache | `candy` | `user`, `inventory.changed` |
| order-service | 4002 | stock and its ledger, shipments, orders, payments, vendor sales | `inventory.changed` | `user`, `candy` |
| store-ui | 3000 | the web frontend | | |

- **Each service has its own database.** Copies of another service's data are built from its events.
- **Stock lives in order-service.** Every change is a ledger row, and the event announcing it is written to an outbox in the same transaction. product-service only displays the count.
- **Delivery is at least once.** Consumers are safe to repeat. product-service and order-service retry a failed message and then move it to `<topic>.dlq`.
- **A payment ends as an order or a refund.** A refused checkout is refunded, and so is a payment that is never confirmed (this needs the Stripe webhook). See [decision 0005](./docs/decisions/0005-idempotent-checkout-and-consumers.md).
- **Sign-in** is a 15 minute access token plus a rotating refresh token. product-service and order-service verify access tokens with the shared secret.

**Who does what**
- **👥 Customers** search and filter the store, check out, follow their orders and cancel before packing.
- **🏪 Vendors** list candies, send stock to the warehouse and see what sold.
- **👨‍💼 Administrators** receive shipments and move orders through packing, shipping and delivery.

### 🛠️ Technology Stack

| Layer | Technology | Used for |
|-------|------------|----------|
| **🎨 Frontend** | Next.js, Chakra UI, React Query | The store, vendor and admin pages |
| **🌐 Ingress** | NGINX Ingress Controller | Routing in Kubernetes |
| **⚙️ Services** | Node.js, TypeScript, Express | REST APIs, health and readiness checks |
| **📡 Messaging** | Apache Kafka (KRaft) | Events between services |
| **💾 Redis** | Sentinel in Kubernetes, single instance locally | Product cache and rate limiting |
| **🗄️ Database** | MongoDB, one database per service | the three services need a replica set for transactions |
| **💳 Payments** | Stripe | PaymentIntents, webhooks, refunds |
| **🖼️ Media** | Cloudinary | Product images |
| **🔍 Observability** | Pino, Prometheus metrics, OpenTelemetry | JSON logs, a checkout SLO, tracing |

## 🎨 Application Screenshots

**User interface built with Next.js and Chakra UI**

### 👥 Customer Journey
| **🏠 Landing Page** | **🛍️ Product Catalog** |
|:---:|:---:|
| ![Home Page](./screenshots/Home%20Page.png) | ![Store](./screenshots/Store.png) |

| **🛒 Shopping Cart & Checkout** | **💳 Secure Payment Processing** |
|:---:|:---:|
| ![Checkout Form](./screenshots/checkout-form.png) | ![Card Payment](./screenshots/card-payment.png) |

| **📊 Order Management** |
|:---:|
| ![Admin Dashboard](./screenshots/user-profile-orders.png) |

### 🏪 Vendor & Admin Features
| **📈 Vendor Dashboard** | **🍭 Product Creation** |
|:---:|:---:|
| ![Vendor Dashboard](./screenshots/Vendor%20dashboard.png) | ![Product Creation](./screenshots/Candy%20creation.png) |

## 🔧 Local Development

### 🚀 Everything in containers

```bash
docker compose -f development/docker-compose.full.yml up -d --build
```

The store is at http://localhost:3000. If ports 3000 or 6379 are taken, set `UI_PORT` and `REDIS_PORT`. Without Stripe and Cloudinary values everything works except checkout and image upload; the header of [docker-compose.full.yml](./development/docker-compose.full.yml) explains how to pass them. To try checkout with no Stripe account, add `-f development/docker-compose.smoke.yml` (a stand-in used by the tests; the card form in the browser still needs real test keys).

**Create the admin account.** Public sign-up cannot create administrators:

```bash
docker compose -f development/docker-compose.full.yml exec -e ADMIN_EMAIL=admin@example.com -e ADMIN_PASSWORD=choose-a-password -e ADMIN_NAME=Admin user-service yarn seed:admin
```

### 🛠️ Services on your machine

Infrastructure in Docker:

```bash
docker compose -f development/docker-compose.dev.yml up -d
```

Then, in each of `user-service`, `product-service`, `order-service` and `store-ui` (Node 20):

```bash
yarn install && yarn dev
```

Each service reads its own env file, none of which is committed:

| File | Needs |
|---|---|
| `user-service/.env` | `NODE_ENV=development`, `PORT=4000`, `MONGO_URI` (ending `?replicaSet=rs0`), `JWT_SECRET`, `KAFKA_URL=localhost:9092` |
| `product-service/.env.development.local` | `PORT=4001`, `SECRET_KEY`, `MONGO_URI` (ending `?replicaSet=rs0`), `KAFKA_URL`, `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `CLOUDINARY_FOLDER_NAME` |
| `order-service/.env.development.local` | `PORT=4002`, `SECRET_KEY`, `MONGO_URI` (ending `?replicaSet=rs0`), `KAFKA_URL`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` |
| `store-ui/.env.local` | `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` |

Give product-service and order-service `ORIGIN=http://localhost:3000` and `CREDENTIALS=true` so the browser may call them. `SECRET_KEY` must equal user-service's `JWT_SECRET`. Use Stripe **test** keys (`sk_test_`, `pk_test_`). Rate limiting in user-service and order-service is on only when `REDIS_HOST` is set (the dev Redis password is in the compose file).

To receive Stripe webhooks locally:

```bash
stripe listen --forward-to localhost:4002/webhooks/stripe
```

A deployed webhook endpoint needs these events: `payment_intent.succeeded`, `payment_intent.payment_failed`, `charge.refunded` and `refund.failed`.

### 🧪 Tests and checks

In each service you change:

```bash
yarn tsc --noEmit
```

```bash
yarn lint
```

```bash
yarn test
```

user-service has no lint script, and store-ui has no tests. CI runs these for changed services, builds the images, and runs the full-stack smoke test.

### 📈 Metrics, dashboards and traces

Each service serves Prometheus metrics on its own port (9464 in containers). For Prometheus, Grafana and Jaeger on top of the stack:

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=http://jaeger:4318 docker compose -f development/docker-compose.full.yml -f development/docker-compose.observability.yml up -d --build
```

Grafana is at http://localhost:3002, Prometheus at http://localhost:9090 and Jaeger at http://localhost:16686.

## 🚀 Deployment with Helm

The chart in [helm-chart](./helm-chart) deploys the services, Kafka (KRaft), Redis, ingress rules and, optionally, an ELK stack. It does **not** deploy MongoDB or create Secrets.

To try it on a laptop, [development/k8s](./development/k8s) has a single command that sets up a local minikube cluster with a test MongoDB, Redis, stand-in Stripe and made-up Secrets. That setup passes the smoke test. The bundled Redis chart's image tags are no longer published under `bitnami/` on Docker Hub: override them, or set `redis.deploy=false` and point `redisConnection` at your own Redis. With the `bitnamilegacy/` copies of those images (no longer updated) the three backend services reached ready through Sentinel; the steps below have not been run end to end.

```bash
brew install minikube kubectl helm
```

```bash
minikube start --memory=8192 --cpus=4 --disk-size=20g
```

```bash
minikube addons enable ingress && minikube addons enable metrics-server
```

Create the secrets the chart reads. Replace every value; the MongoDB for user-service, product-service and order-service must be a replica set:

```bash
kubectl create secret generic jwt-secret --from-literal=secret=CHANGE_ME
kubectl create secret generic kafka-secret --from-literal=url=candyhouse-kafka:9092
kubectl create secret generic user-service-secrets --from-literal=mongo-uri=CHANGE_ME
kubectl create secret generic product-service-secrets --from-literal=mongo-uri=CHANGE_ME
kubectl create secret generic order-service-secrets --from-literal=mongo-uri=CHANGE_ME --from-literal=stripe-secret-key=CHANGE_ME --from-literal=stripe-webhook-secret=CHANGE_ME
kubectl create secret generic cloudinary-secrets --from-literal=cloud-name=CHANGE_ME --from-literal=api-key=CHANGE_ME --from-literal=api-secret=CHANGE_ME --from-literal=folder-name=candyhouse
```

Set the Redis password in your own values file (`redis.auth.password`), then:

```bash
helm install candyhouse ./helm-chart -f my-values.yaml
```

Autoscaling is configured per service and off by default (`autoscaling.enabled`). `monitoring.enabled` adds ServiceMonitors, alert rules and the dashboard for `kube-prometheus-stack`.

Seed the administrator:

```bash
kubectl exec deployment/user-service -- env ADMIN_EMAIL=CHANGE_ME ADMIN_PASSWORD=CHANGE_ME ADMIN_NAME=Admin yarn seed:admin
```

To reach the store, add the cluster address to your hosts file and open http://candyhouse.com:

```bash
echo "$(minikube ip) candyhouse.com" | sudo tee -a /etc/hosts
```

### 📋 Logs in Kubernetes

Services write one JSON object per line. The chart's Filebeat and Logstash ship them to Elasticsearch for Kibana.

| **🔍 Centralized Logging with ELK Stack** |
|:---:|
| ![Kibana Logs](./screenshots/kibana.png) |

## 📡 API

| Service | Routes |
|---|---|
| user-service | `POST /users/register`, `/users/register-vendor`, `/users/login`, `/users/refresh`, `/users/logout` · `GET /users/verify` |
| product-service | `GET /candy`, `/candy/:id` · vendor: `GET /candy/vendor`, `POST /candy`, `PATCH /candy/:id`, `GET /image` |
| order-service | customer: `POST /order`, `POST /order/confirm`, `GET /order/user`, `PATCH /order/:id/cancel` · customer or admin: `GET /order/:id`, `PATCH /order/:id/status` · admin: `GET /order`, `PATCH /order/:id` · `POST /webhooks/stripe` |
| order-service | vendor: `POST /shipments`, `GET /sales/vendor` · vendor or admin: `GET /shipments`, `/shipments/:id` · admin: `POST /shipments/:id/receive`, `/shipments/:id/reject` |

---

## 📄 License

This project is licensed under the [MIT License](LICENSE) - feel free to use it for learning, portfolio purposes, or as a foundation for your own projects.

---

<div align="center">
  
**🍭 A microservices e-commerce platform implementation**

*Demonstrating patterns for scalable, maintainable applications*

[![GitHub](https://img.shields.io/badge/GitHub-yashyenugu-blue?logo=github)](https://github.com/yashyenugu)
[![LinkedIn](https://img.shields.io/badge/LinkedIn-Connect-blue?logo=linkedin)](https://linkedin.com/in/yashyenugu)

</div>