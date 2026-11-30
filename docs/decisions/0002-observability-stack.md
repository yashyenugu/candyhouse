# 0002: Logs, metrics and traces

## Decision
- **Logs:** JSON lines on stdout (Pino), each with `req_id`. The id comes from `X-Request-Id` or is made up,
  is carried in Kafka headers, and follows an event through the outbox. Existing ELK setup stays; it can
  index the fields. File logging was removed.
- **Metrics:** `prom-client` on a separate port (9464 in containers) that the ingress does not route, so
  business counts are not public.
- **Traces:** OpenTelemetry, exported over OTLP when `OTEL_EXPORTER_OTLP_ENDPOINT` is set. HTTP, Express and
  MongoDB are instrumented automatically. Kafka is instrumented by hand: an event is published later, by the
  relay, so the trace context is stored on the outbox row and restored when publishing and consuming.
- **Cluster:** the chart does not install Prometheus. With `monitoring.enabled` it adds ServiceMonitors, the
  alert rules and the dashboard for `kube-prometheus-stack`, which is maintained far better than a copy here.

## Objective
99% of `POST /order/confirm` answer in under 2s over 7 days. Alerts use two-window burn rates: 14.4x over
1h and 5m pages; 6x over 6h and 30m opens a ticket. Rules: `helm-chart/rules/slo.rules.yaml`, tested with
`promtool test rules development/observability/slo.test.yaml`.

## Limits
- Package versions are pinned to releases that still run on Node 16, which the Docker images use.
- A trace starts at the request to a service. The browser does not propagate one, so sign-in and checkout
  are separate traces.
