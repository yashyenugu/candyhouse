# 🍭 CandyHouse - Microservices E-Commerce Platform

> **An e-commerce application built with microservices architecture, event-driven design, and cloud-native deployment patterns.**

[![Architecture](https://img.shields.io/badge/Architecture-Microservices-blue)](#-system-architecture)
[![Deployment](https://img.shields.io/badge/Deployment-Kubernetes-green)](#-deployment-with-minikube)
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

**Architecture:** [diagram](./screenshots/Architecture.png) · [decision records](./docs/decisions) · conventions and service boundaries in [AGENTS.md](./AGENTS.md)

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

![CandyHouse Architecture](./screenshots/Architecture.png)

*Microservices architecture with event-driven communication via Kafka, Redis caching, and Kubernetes orchestration*

### 🚢 Kubernetes Cluster Overview

![Kubernetes Orchestration](./screenshots/kubernetes.png)

*Kubernetes deployment with pod orchestration, ingress routing, and auto-scaling configuration*

### 🎯 Architecture Components

**Core Patterns:**
- **🔄 Event-Driven Architecture**: Asynchronous communication via Apache Kafka
- **🏛️ Database Per Service**: Data isolation with MongoDB per microservice  
- **⚡ Redis Sentinel Caching**: Distributed caching with cache-aside pattern
- **🔐 Stateless Authentication**: JWT-based security across services
- **📈 Horizontal Auto-Scaling**: Kubernetes HPA configuration (1-5 replicas per service)
- **🎭 Multi-Tenant Design**: Separate workflows for vendors, customers, and admins

**Application Features:**
- **👥 Customer Flow**: Product browsing → Cart management → Checkout → Order tracking
- **🏪 Vendor Tools**: Product catalog management → Inventory tracking → Sales analytics  
- **👨‍💼 Admin Interface**: Order management → User administration → System monitoring

**Technical Integration:**
- **Inventory Management**: Kafka events maintain inventory consistency across services
- **Payment Processing**: Stripe webhook integration with transaction handling
- **Image Management**: Cloudinary integration for product images
- **Health Monitoring**: Health checks, structured logging, and metrics endpoints

### 🛠️ Technology Stack & Architecture Components

| Layer | Technology | Purpose & Implementation |
|-------|------------|--------------------------|
| **🎨 Frontend** | Next.js + Chakra UI + React Query | Server-side rendering, responsive design, UI state management |
| **🌐 API Gateway** | NGINX Ingress Controller | Load balancing, SSL termination, service routing |
| **⚙️ Microservices** | Node.js + TypeScript + Express | Business logic, RESTful APIs, health checks |
| **📡 Message Broker** | Apache Kafka + Zookeeper | Event streaming, service decoupling, message delivery |
| **💾 Caching** | Redis Sentinel (Master + 2 Replicas) | Cache-aside pattern, automatic failover, session storage |
| **🗄️ Databases** | MongoDB (per service) | Document storage, service data isolation |
| **🚢 Orchestration** | Kubernetes + Helm Charts | Container orchestration, auto-scaling, deployments |
| **💳 Payments** | Stripe API + Webhooks | Payment processing, transaction handling |
| **🖼️ Media** | Cloudinary | Image optimization, CDN delivery |

### 📊 Event-Driven Communication Flow

**Event-Driven Data Flow (via Apache Kafka):**
- **👤 User Lifecycle Events**: Registration, profile updates → synced to Product & Order services
- **🍬 Product Catalog Events**: Create/update products → synced to Order service for validation  
- **📦 Inventory Management Events**: Stock updates, reservations → real-time inventory consistency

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

## 🚀 Deployment with Minikube

**Run the microservices architecture locally with Kubernetes**

### 🔧 Prerequisites & Setup
```bash
# Install required tools (macOS)
brew install minikube kubectl helm

# Install required tools (Windows)
choco install minikube kubernetes-cli kubernetes-helm

# Start minikube cluster with adequate resources
minikube start --memory=8192 --cpus=4 --disk-size=20g

# Enable required addons
minikube addons enable ingress
minikube addons enable metrics-server
```

### 🚀 One-Command Deployment
```bash
# Clone and deploy
git clone https://github.com/yashyenugu/candyhouse.git
cd candyhouse

# Configure secrets (MongoDB URIs, API keys, JWT secrets)
cp secrets.example.yaml secrets.yaml
# Edit secrets.yaml with your configuration

# Deploy entire platform with Helm
helm install candyhouse ./helm-chart -f secrets.yaml

# Monitor deployment
kubectl get pods -w
```

**Create the admin account:** public sign-up cannot create admins, so once the services are up, seed one with `yarn seed:admin`: `kubectl exec deployment/user-service -- env ADMIN_EMAIL=<email> ADMIN_PASSWORD=<password> ADMIN_NAME=<name> yarn seed:admin` (safe to re-run).

### 🌐 Access the Platform
```bash
# Get minikube IP and configure local access
minikube ip
echo "$(minikube ip) candyhouse.com" | sudo tee -a /etc/hosts

# Access the application
open http://candyhouse.com
```

### 🔍 Monitor the System
```bash
# View Kafka events
kubectl port-forward svc/candyhouse-kafka-ui 8080:8080
open http://localhost:8080

# View service logs
kubectl logs -f deployment/candyhouse-store-ui
kubectl logs -f deployment/candyhouse-order-service
kubectl logs -f deployment/candyhouse-product-service

# Check auto-scaling status
kubectl get hpa

# Monitor Redis cluster
kubectl get pods -l app=redis
```

## 🔧 Technical Implementation Details

### 🎯 Architecture Patterns

**🔄 Event-Driven Communication:**
- Apache Kafka handles asynchronous message passing between microservices
- Services publish events for user registration, product updates, and inventory changes
- Event consumers maintain eventual consistency across service boundaries

**⚡ Distributed Caching:**
- Redis Sentinel configuration with master-slave replication
- Two sentinel nodes provide automatic failover capabilities
- Cache-aside pattern implemented for product catalog queries
- TTL-based expiration for session data and temporary storage

**📊 Data Management:**
- Each microservice maintains its own MongoDB database
- Service-specific data models prevent cross-service dependencies
- Database connections pooled and configured per service requirements

**📋 Centralized Logging:**
- ELK Stack (Elasticsearch, Logstash, Kibana) integration for log aggregation
- Structured JSON logging with Winston across all services
- Filebeat agents collect and ship logs to Logstash for processing
- Real-time log analysis and filtering through Kibana interface

| **🔍 Centralized Logging with ELK Stack** |
|:---:|
| ![Kibana Logs](./screenshots/kibana.png) |

### 🛠️ Infrastructure Configuration

**🚢 Container Orchestration:**
- Kubernetes deployment manifests define service specifications
- Helm charts provide templated configuration management
- Horizontal Pod Autoscaler configured for CPU and memory thresholds
- Resource requests and limits defined for each service container
- ConfigMaps and Secrets manage environment-specific configuration

## 🔧 Local Development

**Two development options: Lightweight Docker setup or Full Kubernetes simulation**

### 🚀 Option 1: Lightweight Development (Recommended)

**Fast development setup with minimal resource usage (1-2GB RAM)**

#### 📦 Start Infrastructure Services
```bash
# Start MongoDB, Redis, Kafka, and admin UIs
docker-compose -f development/docker-compose.dev.yml up -d

# Verify services are running
docker-compose -f development/docker-compose.dev.yml ps
```

#### 🛠️ Run Microservices Natively
```bash
# Terminal 1: User Service
cd user-service && npm install && npm run dev      # Port 7000

# Terminal 2: Product Service  
cd product-service && npm install && npm run dev   # Port 4000

# Terminal 3: Order Service
cd order-service && npm install && npm run dev     # Port 5000

# Terminal 4: Frontend
cd store-ui && npm install && npm run dev          # Port 3000
```

#### 🌐 Access Application
- **🍭 CandyHouse App**: http://localhost:3000

#### ⚙️ Environment Configuration
Create env files in each service directory:

**store-ui/.env**
```bash
# Global Environment Settings
NODE_ENV=development
PORT=3000

# Backend Microservices Base URLs (for local development)
USER_SERVICE_BASE_URL=http://localhost:7000
PRODUCT_SERVICE_BASE_URL=http://localhost:4000
ORDER_SERVICE_BASE_URL=http://localhost:5000

# Cloudinary Configuration (for image uploads)
CLOUDINARY_CLOUD_NAME=your-cloudinary-cloud-name
CLOUDINARY_API_KEY=your-cloudinary-api-key
CLOUDINARY_API_SECRET=your-cloudinary-api-secret
CLOUDINARY_FOLDER_NAME=candyhouse

# Stripe Configuration (for payments)
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=pk_test_your_stripe_publishable_key_here
```

**user-service/.env.development.local**
```bash
NODE_ENV=development
PORT=7000
MONGO_URI=mongodb://localhost:27017/candyhouse-users
JWT_SECRET=dev-jwt-secret-not-for-production-min-32-chars
JWT_EXPIRES_IN=24
KAFKA_URL=localhost:9092
```

**product-service/.env.development.local**
```bash
NODE_ENV=development
MONGO_URI=mongodb://localhost:27017/candyhouse-products
KAFKA_URL=localhost:9092
REDIS_HOST=localhost
REDIS_PORT=6379
REDIS_PASSWORD=dev-redis-password
REDIS_USE_SENTINEL=false
CLOUDINARY_CLOUD_NAME=your-cloudinary-cloud-name
CLOUDINARY_API_KEY=your-cloudinary-api-key
CLOUDINARY_API_SECRET=your-cloudinary-api-secret
```

**order-service/.env.development.local**
```bash
NODE_ENV=development
MONGO_URI=mongodb://localhost:27017/candyhouse-orders
KAFKA_URL=localhost:9092
STRIPE_SECRET_KEY=sk_test_your_stripe_secret_key_here
```

#### 🔧 External Services Setup
Before running the application, you'll need to set up these external services:

**🎨 Cloudinary (Image Management)**:
1. Create account at [https://cloudinary.com](https://cloudinary.com)
2. Get credentials from [https://cloudinary.com/console](https://cloudinary.com/console)
3. Update `CLOUDINARY_*` variables in your `.env.development.local` files

**💳 Stripe (Payment Processing)**:
1. Create account at [https://stripe.com](https://stripe.com)
2. Get API keys from [https://dashboard.stripe.com/apikeys](https://dashboard.stripe.com/apikeys)
3. Use **Publishable Key** (`pk_test_...`) for `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`
4. Use **Secret Key** (`sk_test_...`) for `STRIPE_SECRET_KEY`

#### 🛑 Stop Development Environment
```bash
# Stop all infrastructure services
docker-compose -f development/docker-compose.dev.yml down

# Remove volumes (optional - clears all data)
docker-compose -f development/docker-compose.dev.yml down -v
```

### 🚢 Option 2: Full Kubernetes Simulation

**Full Kubernetes deployment with auto-scaling (6-8GB RAM)**

Follow the [Deployment with Minikube](#-deployment-with-minikube) section above for the complete Kubernetes setup with Helm charts.

### 🧪 Testing & Quality
```bash
# Run tests across all services
npm run test                 # Unit tests
npm run test:integration     # Integration tests
npm run test:e2e            # End-to-end tests

# Code quality checks
npm run lint                # ESLint
npm run format             # Prettier
npm run type-check         # TypeScript
```

### 📡 API Documentation
- **User Service**: `http://localhost:7000/docs` - Authentication & user management
- **Product Service**: `http://localhost:4000/docs` - Product catalog & inventory
- **Order Service**: `http://localhost:5000/docs` - Order processing & payments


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