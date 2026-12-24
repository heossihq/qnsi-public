# QNSI

**Find the cryptography in your code that a quantum computer will break. One command, no account, and your source never leaves your machine.**

[![npm](https://img.shields.io/npm/v/@heossihq/qnsi?label=%40heossihq%2Fqnsi)](https://www.npmjs.com/package/@heossihq/qnsi)
[![PyPI](https://img.shields.io/pypi/v/qnsi)](https://pypi.org/project/qnsi/)
[![crates.io](https://img.shields.io/crates/v/qnsi)](https://crates.io/crates/qnsi)
[![Maven Central](https://img.shields.io/maven-central/v/com.heossi/qnsi)](https://central.sonatype.com/artifact/com.heossi/qnsi)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE.md)

```bash
npx -y @heossihq/qnsi@latest crypto scan ./
```

```text
┌─────────┬───────────────┬──────────────┬─────────────┬────────────┬───────────────────────────────────────┐
│ (index) │ path          │ algorithm    │ class       │ confidence │ rule                                  │
├─────────┼───────────────┼──────────────┼─────────────┼────────────┼───────────────────────────────────────┤
│ 0       │ 'agree.go:3'  │ 'ml-kem-768' │ 'pqc'       │ 'medium'   │ 'go-pqc-imports'                      │
│ 1       │ 'login.js:3'  │ 'rsa-2048'   │ 'classical' │ 'high'     │ 'js-node-crypto-generate-keypair-rsa' │
│ 2       │ 'login.js:4'  │ 'md5'        │ 'classical' │ 'high'     │ 'js-node-crypto-weak-hash'            │
│ 3       │ 'tokens.py:3' │ 'ecdsa-p256' │ 'classical' │ 'high'     │ 'py-cryptography-ec-curve'            │
└─────────┴───────────────┴──────────────┴─────────────┴────────────┴───────────────────────────────────────┘
✓ 4 findings in 3 files (0 skipped)
```

That is the output of version 0.10.0 on a three-file sample. If the scanner is useful to you, star this repository so other people can find it.

[Website](https://qnsi.heossi.com) | [Documentation](https://docs.qnsi.heossi.com) | [Packages](PACKAGES.md) | [Machine-readable package index](PACKAGE-INDEX.json) | [Live PQC verification](https://qnsi.heossi.com/verify) | [Benchmarks](https://qnsi.heossi.com/benchmarks) | [System status](https://qnsi.heossi.com/status) | [Start free](https://platform.qnsi.heossi.com/sign-in?mode=sign-up)

## Scan your code

The scanner reads JavaScript, TypeScript, Python, Java, Kotlin, Go, C, C++, C#, Rust and configuration files. It reports:

- **Public-key cryptography that a quantum computer breaks:** RSA, DSA, ECDSA, ECDH and Diffie-Hellman.
- **Cryptography that is already weak:** MD5, SHA-1, DES, 3DES and RC4.
- **Post-quantum and hybrid use:** ML-KEM, ML-DSA, SLH-DSA and hybrid constructions, so you can see what has already moved.

Write a Cryptographic Bill of Materials (CBOM) in CycloneDX 1.7, or plain JSON for your own tools:

```bash
npx -y @heossihq/qnsi@latest crypto scan ./ --format cbom --output crypto.cbom.json
npx -y @heossihq/qnsi@latest crypto scan ./ --format json --output findings.json
```

Two related commands also work without an account:

| Command                         | What it reads                                                                                     |
| ------------------------------- | ------------------------------------------------------------------------------------------------- |
| `qnsi crypto deps ./`           | Lockfiles for npm, pnpm, yarn, Cargo, Poetry, uv, pip, Go and NuGet, reported as a CycloneDX SBOM |
| `qnsi crypto image <reference>` | The Debian and Alpine packages, and lockfile dependencies, inside a container image               |

**What leaves your machine:** a local scan makes no network request; `npx` itself downloads the package from npm. Findings are sent to QNSI only if you add `--upload` with scanner credentials, and even then without file contents or source lines.

**What a finding means:** the scanner matches patterns and does not run your code. A finding is something to review, not proof of a vulnerability, and a clean scan does not prove that a project has no cryptography at risk. Algorithm names chosen at run time, generated code and binaries can be missed.

**Exit code:** findings do not fail the command, so it is safe to add to a build. **Runtime:** Node.js 26.13.1 or newer is the supported version.

Read the [scanner guide](apps/docs/content/crypto/source-code-scanning.md) or the [scanner source and rules](packages/qnsi/src/code-scan/). Prefer an editor? The [QNSI extension for VS Code](https://marketplace.visualstudio.com/items?itemName=Heossi.qnsi) scans a workspace locally and shows each finding in the Problems panel.

Found a missed algorithm or a false positive? [Open an issue](https://github.com/heossihq/qnsi-public/issues/new/choose) with a few lines that reproduce it.

## Found something? What comes next

A scan shows one repository at one moment. Changing the cryptography safely, across every system, is the larger job.

- **On your own:** start with the high-confidence public-key findings, and scan again after each change. Local scans stay free, with no limit on how many you run.
- **As a team:** create a [free account](https://platform.qnsi.heossi.com/sign-in?mode=sign-up) and [upload findings to a shared inventory](apps/docs/content/crypto/source-code-scanning.md#upload-findings-to-crypto-inventory). The free plan limits how many repositories, stored findings and daily uploads you get, and [paid plans](https://qnsi.heossi.com/pricing) raise those limits. Your workspace's billing page shows your repository limit.
- **As an enterprise:** plan the move with the [migration journey](apps/docs/content/migration/journey.md), then see the [deployment model](#deployment-model) and [evaluation paths](#enterprise-evaluation-paths), or [talk to us](https://qnsi.heossi.com/contact).

## Build with the SDKs

The SDKs are how developers connect workloads to QNSI infrastructure. They are not the entire product.

### Install

The canonical [package catalog](PACKAGES.md) lists every public integration artifact, exact version, registry, role, source path, and install command. Its machine-readable companion is [`PACKAGE-INDEX.json`](PACKAGE-INDEX.json). Packages are published to their ecosystem registries; they do not expose the private QNSI service monorepo.

| Runtime                    | Package                                      | Install                                                                                    |
| -------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------ |
| TypeScript / Node.js       | [`@heossihq/qnsi`](packages/qnsi/)           | `pnpm add @heossihq/qnsi`                                                                  |
| Python                     | [`qnsi`](sdks/python/qnsi/)                  | `pip install qnsi`                                                                         |
| Go                         | [`qnsi`](sdks/go/qnsi/)                      | `go get github.com/heossihq/qnsi-public/sdks/go/qnsi@v0.5.0`                      |
| Rust                       | [`qnsi`](sdks/rust/qnsi/)                    | `cargo add qnsi`                                                                           |
| JVM / Android              | [`com.heossi:qnsi`](sdks/jvm/)               | `implementation("com.heossi:qnsi:0.5.0")`                                        |
| iOS / macOS (Swift)        | [`qnsi-swift`](sdks/swift/)                  | `.package(url: "https://github.com/heossihq/qnsi-public.git", exact: "0.2.0")` |
| Device PQC (JVM / Android) | [`com.heossi:qnsi-crypto`](sdks/jvm/crypto/) | `implementation("com.heossi:qnsi-crypto:0.1.0")`                              |
| MCP                        | [`@heossihq/qnsi-mcp`](packages/mcp-server/) | `pnpm add @heossihq/qnsi-mcp`                                                              |

The unified TypeScript package also installs the `qnsi` CLI.

Five [runnable TypeScript scenarios](packages/qnsi/examples/README.md) cover KMS sign/verify, vault lifecycle, read-only inventory and CBOM, audit ingestion, and storage round-trip behavior. Use a non-production tenant and review each scenario's persistent-effect boundary before execution.

### TypeScript quick start

The SDKs call the hosted service, so they need an API key from a [free account](https://platform.qnsi.heossi.com/sign-in?mode=sign-up).

```ts
import { QnsiClient } from "@heossihq/qnsi";

const qnsi = new QnsiClient({ apiKey: process.env.QNSI_API_KEY! });

const key = await qnsi.kms.createKey({
	algorithm: "ml-dsa-65",
	purpose: "signing",
});

const message = new TextEncoder().encode("hello from QNSI");
const signature = await qnsi.kms.sign(key.keyId as string, message);
const valid = await qnsi.kms.verify(key.keyId as string, message, signature);
```

See the [developer documentation](https://docs.qnsi.heossi.com/getting-started) for authentication, API examples, and SDK-specific guides.

## What is public here

- [`packages/qnsi/`](packages/qnsi/) - unified TypeScript SDK, browser PQC subpath, integrations, and CLI
- [`packages/mcp-server/`](packages/mcp-server/) - MCP server for QNSI tools
- [`packages/cryptography/`](packages/cryptography/) - shared PQC abstractions
- [`@heossihq/qnsi-agent`](https://www.npmjs.com/package/@heossihq/qnsi-agent) - host discovery agent (prebuilt package; source is private)
- [`apps/vscode-extension/`](apps/vscode-extension/) - Apache-2.0 workspace scanning and QNSI editor integration
- [`sdks/`](sdks/) - Python, Go, Rust, JVM / Android, and Swift SDK source (device PQC modules included)
- [`apps/docs/content/`](apps/docs/content/) - public product and API documentation
- [`apps/web/scripts/`](apps/web/scripts/) - reproducible conformance and benchmark runners
- [`apps/web/public/pqc-evidence/`](apps/web/public/pqc-evidence/) - published conformance evidence
- [`apps/web/public/pqc-benchmarks/`](apps/web/public/pqc-benchmarks/) - published benchmark datasets
- [`apps/web/lib/qnsi-use-cases/`](apps/web/lib/qnsi-use-cases/) - sourced public use-case catalog and reference register
- [`PACKAGES.md`](PACKAGES.md) and [`PACKAGE-INDEX.json`](PACKAGE-INDEX.json) - canonical human-readable and machine-readable distribution catalog
- [`SHA256SUMS`](SHA256SUMS) - SHA-256 digest for every exported source file plus the generated README and manifest

The public surface is designed to answer three questions without access to the private service implementation:

- **Can developers integrate it?** Inspect the SDKs, types, CLI, MCP server, examples, and API documentation.
- **Can security teams evaluate it?** Re-run the conformance and benchmark tooling and inspect the generated evidence.
- **Can operators understand the boundary?** Review the architecture, deployment, identity, migration, security, and support documentation.

## Verify before you trust

QNSI publishes public surfaces that can be exercised without trusting this README:

- [Live PQC sandbox](https://qnsi.heossi.com/verify) for fresh ML-KEM, ML-DSA, and SLH-DSA operations
- [NIST conformance evidence](https://qnsi.heossi.com/verify/conformance) with public runner source in this repository
- [Reproducible performance benchmarks](https://qnsi.heossi.com/benchmarks) with machine-readable datasets
- [Security and assurance hub](https://qnsi.heossi.com/security) for evidence boundaries and public artifacts
- [Production status](https://qnsi.heossi.com/status) for externally visible service health

## The QNSI platform

QNSI is running security infrastructure, not a cryptography wrapper or a single-purpose developer tool. The scanner above is the part you can use on its own. Behind it is a hosted trust layer for key management, secrets, encrypted storage, cryptographic discovery, governed migration and audit evidence, used through authenticated APIs, SDKs, the CLI and MCP. This repository is its public, inspectable integration and evidence surface.

QNSI sits between workloads and their trust dependencies. Existing applications and infrastructure stay in place; QNSI centralizes how cryptographic policy is decided, enforced, observed, and evidenced.

```mermaid
flowchart LR
  subgraph Estate["Customer estate"]
    Apps["Applications and APIs"]
    AI["AI agents and workloads"]
    Clouds["AWS, Azure, GCP and SaaS"]
    HSMs["Customer HSMs and key stores"]
  end

  Edge["QNSI Edge\nAuthentication, tenant routing, entitlement and capability gates"]

  subgraph QNSI["QNSI trust layer"]
    Identity["Identity and Decision\nAuthentication, access control, policy"]
    Control["Control Plane\nTenancy, entitlements, platform APIs"]
    Data["Data Plane\nKMS, vault, encrypted storage, search"]
    Evidence["Evidence Plane\nAudit chain, attestations, evidence packs"]
    Operations["Operations Plane\nCrypto inventory, migration, security monitoring, observability"]
  end

  Apps --> Edge
  AI --> Edge
  Clouds --> Edge
  HSMs --> Edge
  Edge --> Identity
  Edge --> Control
  Edge --> Data
  Identity --> Evidence
  Control --> Evidence
  Data --> Evidence
  Operations --> Evidence
  Operations --> Clouds
  Operations --> HSMs
```

### Platform planes

| Plane                 | What QNSI operates                                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Identity and Decision | Authentication, workforce and tenant identity, role and attribute policy, access decisions, and capability enforcement         |
| Control               | Tenant lifecycle, entitlements, service configuration, platform administration, and policy distribution                        |
| Data                  | Key management, secrets vault, encrypted object storage, encrypted search, signing, encryption, and cryptographic operations   |
| Evidence              | Signed audit evidence, cryptographic attestations, evidence packs, and machine-readable security artifacts                     |
| Operations            | Cryptographic inventory, posture analysis, migration orchestration, security monitoring, incident workflows, and observability |

The edge is the transport-policy boundary. It authenticates requests, resolves tenant context, enforces entitlements and capabilities, applies rate limits, and routes calls to the appropriate service plane. Service APIs are not treated as a flat collection of unrelated endpoints.

### A request becomes an evidence-bearing operation

The public SDKs and tools enter the same controlled service boundary. A request is authenticated and tenant-scoped before it reaches an eligible service. Policy decisions, the operation result, and available evidence then travel back through the edge. Signing paths can require independent provider cross-verification when the selected tier and deployment qualify for it.

```mermaid
sequenceDiagram
  autonumber
  participant Workload as Application, agent, CLI or MCP
  participant Edge as QNSI Edge
  participant Decision as Identity and Decision
  participant Service as Eligible service plane
  participant Verify as Independent provider check
  participant Evidence as Audit and Evidence

  Workload->>Edge: Authenticated, tenant-scoped request
  Edge->>Decision: Resolve identity, entitlement, policy and capability
  Decision-->>Edge: Permit or deny with decision context
  Edge->>Service: Route permitted operation
  opt Qualified signing policy
    Service->>Verify: Cross-verify eligible signature operation
    Verify-->>Service: Provider attestation or fail closed
  end
  Service->>Evidence: Record available operation and decision evidence
  Service-->>Edge: Result with bounded evidence references
  Edge-->>Workload: Response
```

This diagram describes the control flow, not a blanket availability claim. Cross-verification is policy, tier, provider, and deployment dependent. The [capability registry](apps/web/lib/public-capabilities.ts) states the evidence boundary for each public capability.

### Why this is infrastructure, not a toolkit

| A cryptography toolkit gives a team        | QNSI operates around the cryptography                                                                     |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| Primitive implementations and local APIs   | Authenticated tenant boundaries, policy decisions, entitlements, rate limits, and service routing         |
| Application-owned key and secret lifecycle | Central key, secret, custody, rotation, storage, and access-control surfaces                              |
| Code-level algorithm selection             | Governed policy, migration waves, compatibility boundaries, and fail-closed controls                      |
| Local logs and test output                 | Audit-chain contracts, attestations, evidence packs, conformance runners, and operational telemetry       |
| A component to assemble                    | A multi-plane trust layer consumed through APIs, SDKs, CLI, MCP, agents, and enterprise deployment models |

The public source is intentionally integration-facing. The hosted control, data, evidence, and operations planes remain operated infrastructure.

### From inventory to operated trust

QNSI covers the whole cryptographic migration lifecycle:

1. **Connect** existing cloud accounts, repositories, key stores, HSMs, applications, and infrastructure sources.
2. **Discover** cryptographic assets, algorithms, certificates, keys, secrets, dependencies, and exposure paths.
3. **Analyze** posture, quantum risk, policy gaps, dependencies, and migration readiness.
4. **Govern** the target policy, approvals, ownership, evidence requirements, and rollout plan.
5. **Migrate** workloads through hash-bound plans, controlled waves, cutover confirmation, and recovery controls.
6. **Validate and operate** the production path with readiness evidence, inventories, audit trails, monitoring, and continuous policy enforcement.

Read the [migration journey](apps/docs/content/migration/journey.md), [governed execution model](apps/docs/content/migration/governed-execution.md), and [SDK cutover model](apps/docs/content/sdk/overview.md) in this repository.

### Deployment model

| Topology                | Availability boundary                                                            |
| ----------------------- | -------------------------------------------------------------------------------- |
| QNSI Cloud              | Live managed service and the default self-service topology                       |
| VPC-peered              | Provisioned per tenant through an enterprise engagement                          |
| Private endpoint        | Provisioned per tenant using the relevant cloud private-connectivity service     |
| On-premises             | Customer-environment deployment delivered through an enterprise engagement       |
| Air-gapped or sovereign | Isolated, contract-scoped deployment with customer-specific operating procedures |

Cloud is the public live service today. VPC, private endpoint, on-premises, air-gapped, and sovereign topologies are not presented as instant self-service features; they are provisioned and scoped per tenant.

Network topology is only one deployment axis. Enterprise qualification also covers tenancy isolation, custody provider and configuration, region and failover policy, compute class, telemetry handling, and the evidence required by the customer control environment.

### Representative infrastructure scenarios

These are reference operating patterns backed by public contracts and source catalogs. They are not claims about unnamed customer deployments.

#### 1. Discover and govern a cryptographic estate

Cloud connectors, TLS and certificate discovery, host agents, repository scanning, secret-manager sources, and normalized inventory imports feed an accountable cryptographic inventory. Teams can then apply policy and exposure context, create a migration backlog, execute governed waves, and reconcile CBOM, QBOM, SBOM, and signed findings after cutover.

**Inspect:** [source-code scanning](apps/docs/content/crypto/source-code-scanning.md), [migration journey](apps/docs/content/migration/journey.md), and the [public discovery capability contract](apps/web/lib/public-capabilities.ts).

#### 2. Move application trust out of application code

An application calls QNSI through a supported SDK, REST, CLI, or MCP surface. The edge establishes the tenant and entitlement boundary; eligible key, vault, storage, search, or AI operations execute behind policy; and available decision and operation evidence is recorded for later review. Existing workload code consumes a stable integration surface while custody, rotation, authorization, and evidence remain infrastructure concerns.

**Inspect:** the [TypeScript SDK](packages/qnsi/), [Python SDK](sdks/python/qnsi/), [Go SDK](sdks/go/qnsi/), [Rust SDK](sdks/rust/qnsi/), [JVM SDK](sdks/jvm/), [Swift SDK](sdks/swift/), and [API documentation](apps/docs/content/api/).

#### 3. Qualify a regulated or disconnected deployment

The public cloud service is the default starting point. A regulated program can qualify a VPC-peered, private-endpoint, on-premises, or air-gapped topology per tenant, including network path, tenancy isolation, custody, region, failover, compute, telemetry, and evidence requirements. Local discovery and signed offline evidence contracts support estates where repository contents or runtime telemetry cannot leave the customer boundary.

**Boundary:** enterprise topologies are scope-specific and provisioned through an engagement. Their availability and assurance are not inferred from source presence.

#### 4. Preserve existing custody while migrating policy

QNSI defines capability-gated customer-managed custody connectors so an eligible, qualified HSM or vault can remain part of the operating model. Connector source alone does not prove a named device, firmware, mechanism, or deployment. Each custody path must qualify module loading, capabilities, operations, failure behavior, audit effects, and certificate scope before it is represented as supported.

**Inspect:** [HSM integration guidance](apps/docs/content/kms/hsm-integration.md) and the [key-management capability boundary](apps/web/lib/public-capabilities.ts).

#### Post-quantum security is part of the control system

QNSI exposes ML-KEM, ML-DSA, and SLH-DSA operations, hybrid policy options, tenant cryptographic policy, provider attestation, and public conformance and benchmark evidence. Algorithm availability depends on the selected policy, provider, runtime, and deployment boundary. Public evidence is linked below so claims can be evaluated independently.

QNSI does not use this repository to claim that every implementation or deployment is FIPS validated. Validation status and evidence boundaries are stated explicitly in the [security documentation](apps/docs/content/security/).

### Public use-case and capability library

QNSI publishes the source data behind its discovery surfaces instead of presenting an uninspectable list of marketing claims:

- [100 sourced operational use cases across 25 sectors](apps/web/lib/qnsi-use-cases/catalog.ts), with the [primary and regulatory source register](apps/web/lib/qnsi-use-cases/sources.ts)
- [Developer implementation patterns](apps/web/lib/developer-use-cases.ts) with code snippets and explicit verification boundaries
- [Industry solution briefs](apps/web/lib/solutions-catalog.ts) for security and compliance evaluation
- [Buyer problem catalog](apps/web/lib/use-case-catalog.ts) organized by operating context and security program
- [Canonical public capability registry](apps/web/lib/public-capabilities.ts) with maturity and evidence boundaries

These are solution and integration patterns, not invented customer deployments. Each catalog distinguishes source presence, deployment qualification, and independently verifiable evidence.

#### Capability maturity is explicit

| Registry status          | What it means                                                                                               |
| ------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `production-surface`     | A public route or experience is exposed, with the registry naming what is and is not independently verified |
| `source-implemented`     | Relevant contracts or implementation exist in source; deployment behavior is not inferred                   |
| `deployment-qualified`   | Availability depends on a named, observed deployment qualification                                          |
| `statement-of-direction` | Directional only; not presented as an available capability                                                  |

Source presence, a package release, a passing test, and production proof are different evidence levels. The [canonical registry](apps/web/lib/public-capabilities.ts) records the current status and boundary rather than allowing pages to invent their own maturity language.

### Enterprise evaluation paths

| Evaluator                          | Start here                                                                                                                                                  | What can be assessed publicly                                                                                         |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Enterprise architect               | [Platform architecture](apps/docs/content/architecture/) and the deployment model above                                                                     | Trust boundaries, integration surfaces, service planes, topology choices, and public/private responsibility split     |
| Security or cryptography lead      | [Security documentation](apps/docs/content/security/), [conformance runners](apps/web/scripts/), and [published evidence](apps/web/public/pqc-evidence/)    | Algorithm and provider boundaries, reproducibility, evidence limitations, and stated assurance scope                  |
| Platform engineer                  | [SDK documentation](apps/docs/content/sdk/), packages, agents, CLI, and MCP                                                                                 | Integration contracts, runtime support, local workflows, and migration patterns                                       |
| Risk, audit, or compliance         | [Audit documentation](apps/docs/content/audit/) and [security and assurance hub](https://qnsi.heossi.com/security)                                          | Evidence models, control mappings, retention and export contracts, and where production verification remains required |
| Procurement or technical diligence | [Capability registry](apps/web/lib/public-capabilities.ts), [system status](https://qnsi.heossi.com/status), licenses, security policy, and export manifest | Maturity boundaries, public artifacts, operating status, licensing, disclosure process, and source provenance         |

For a consolidated review, use the [enterprise reference architectures](apps/docs/content/architecture/reference-architectures.md) and [enterprise diligence index](apps/docs/content/security/enterprise-diligence.md).

## Public and private source boundary

The hosted QNSI core services and infrastructure are maintained in the private `heossihq/qnsi` monorepo. This public repository contains the customer-facing SDKs, tooling, documentation, and reproducibility artifacts needed to understand, evaluate, and integrate with QNSI. Secrets, private documentation, deployment configuration, and core service implementation are excluded by a denylisted, fail-closed exporter.

Licensing is per package. Public SDK packages are Apache-2.0 licensed unless their local license states otherwise. See [LICENSE.md](LICENSE.md) and the license file inside each package.

For security reports, follow [SECURITY.md](SECURITY.md). For contributions and issue reporting, see [CONTRIBUTING.md](CONTRIBUTING.md).

## Export provenance

Private source revision: `6f9adc997f1342a6d8d85dbc20b20abcc1643707`

The machine-readable export inventory and generation timestamp are recorded in [`MANIFEST.json`](MANIFEST.json).
Verify the exported tree with `sha256sum -c SHA256SUMS` from the repository root.
Verify every catalog version against its canonical registry with `python3 scripts/automation/verify-qnsi-package-index.py PACKAGE-INDEX.json`.
