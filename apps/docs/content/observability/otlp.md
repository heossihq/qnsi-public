---

title: OpenTelemetry (OTLP)
version: 0.0.1
last_updated: 2026-11-30
copyright: 2025 HEOSSI. All rights reserved.
---

# OpenTelemetry (OTLP)

QNSI's own services export traces, metrics and logs with the OpenTelemetry Protocol. The receiver
is the observability service, inside QNSI's network:

```
POST /otlp/v1/traces
POST /otlp/v1/metrics
POST /otlp/v1/logs
```

It accepts a QNSI service credential only. It is not available at `https://api.qnsi.heossi.com`:
a customer session or API key cannot send telemetry to QNSI, and a collector cannot be pointed at
it from outside.

The receiver takes OTLP JSON, protobuf, octet-stream, gRPC and Google protobuf content types and
forwards the body byte for byte to the configured collector. A missing token returns `401`; a
valid JWT with the wrong audience returns `403`. An accepted response proves that the receiver
authorized and processed the request. It does not prove that a downstream collector indexed the
signal.

## What a workspace can read

Use [Metrics](./metrics), [Tracing](./tracing), [Logs](./logs) and [Alerts](./alerts) for what the
platform reports about its own operation.

## Deployments you operate

In a deployment you run yourself, the receiver is reachable on your network and takes the
credential you configure for it. Keep that credential in your secret manager and rotate it with
the other service credentials; never commit it in a collector file.
