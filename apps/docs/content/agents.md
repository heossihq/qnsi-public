---

title: "Host Agents"
description: "Deploy the QNSI Host Agent to discover cryptographic assets across your server fleet and report them to the QNSI platform."
version: 0.2.0
last_updated: 2026-12-15
copyright: © 2025 HEOSSI. All rights reserved.
license: BSL-1.1
source_files:

- /apps/qnsp-agent/src/index.ts
- /apps/qnsp-agent/src/config.ts
- /apps/qnsp-agent/src/scanner.ts
- /apps/qnsp-agent/src/reporter.ts
- /apps/qnsp-agent/src/scan-checkpoint.ts
- /apps/qnsp-agent/src/offline-bundle.ts
- /apps/qnsp-agent/src/crypto-config.ts
- /apps/qnsp-agent/src/process-libraries.ts
- /apps/qnsp-agent/src/network/discovery.ts
- /services/crypto-inventory-service/src/connectors/host-agent-connector.ts
- /services/crypto-inventory-service/src/routes/agents.ts
- /services/crypto-inventory-service/src/services/agent-auth.ts
- /services/crypto-inventory-service/src/services/tenant-connector-factory.ts
- /packages/pricing/src/catalog.ts

---

# Host Agents

The QNSI Host Agent is a lightweight CLI daemon that discovers cryptographic assets on your servers - SSH keys and host keys, TLS certificates, PKCS#12/JKS keystores, crypto configuration directives, crypto libraries loaded by running processes, and TLS listeners on the host's own 127.0.0.1, plus (on an explicit allowlist) TLS, STARTTLS, SSH and IKEv2 endpoints on your private network - and reports them to the QNSI platform for inventory, exposure analysis, and PQC migration planning.

Host Agents are one of the two primary discovery modes in QNSI:

- **Cloud/API connectors** for managed providers with usable APIs
- **QNSI host agents** for host-local evidence on the server each agent runs on, including private, self-hosted, and on-prem servers

Use agents when the assets live on a server's filesystem or localhost listeners rather than behind a provider API. Each agent inventories only its own host: it does not discover other hosts on a private network, and it does not inspect running processes.

## Prerequisites

- Node.js 26.13.1 or later
- An active QNSI tenant
- `host-agent-ingestion` feature enabled for your tenant (contact your account team if not enabled)
- `tenant_admin` role to register agents

## Quick Start

In the migration journey, agents support the **Connect** and **Discover** stages. They do not replace application cutover. Migration is only complete once production trust dependencies are consumed from QNSI services and continuously validated by QNSI.

### 1. Register an agent

In the QNSI portal, navigate to **Crypto Posture → Host Agents → Register Agent**.

Give the agent a name (e.g. `web-01-prod`) and click **Register Agent**. You will receive:

- **Agent ID** - a UUID identifying this agent
- **Agent Secret** - a 64-character hex string shown **once only**. Store it securely.

Alternatively, register via the API:

```bash
curl -sS -X POST \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -H "x-qnsp-tenant-id: $TENANT_ID" \
  -d '{"name": "web-01-prod"}' \
  https://api.qnsi.heossi.com/proxy/crypto/v1/agents
```

Response:

```json
{
	"agent": {
		"id": "<agent-uuid>",
		"name": "web-01-prod",
		"status": "active",
		"labels": {},
		"lastSeenAt": null,
		"createdAt": "2026-03-06T00:00:00.000Z",
		"updatedAt": "2026-03-06T00:00:00.000Z"
	},
	"secret": "<64-char-hex-secret>",
	"warning": "Store this secret securely. It will not be shown again."
}
```

Each plan allows a number of registered agents, counted whatever their status (`hostAgents` in the pricing catalog): Free 3, Dev Starter 5, Dev Pro 25, Dev Elite 40, Dev Team 50, Business Team 100, Business Advanced 200, Business Elite 300, Enterprise Standard 500, Enterprise Pro 1,000, and unlimited on Enterprise Elite and Specialized. Past the limit, registration returns `429` with code `HOST_AGENT_LIMIT`; remove an agent or upgrade to add more.

### 2. Install the agent

```bash
npm install -g @heossihq/qnsi-agent
```

This installs the `qnsi-agent` command (`qnsp-agent` remains as an alias). Requires Node.js 26.13.1+.

### 3. Configure the agent

Run the interactive setup wizard:

```bash
qnsi-agent configure
```

Or set environment variables directly:

```bash
export QNSI_AGENT_ID=<agent-uuid>
export QNSI_AGENT_SECRET=<64-char-hex-secret>
export QNSI_ENDPOINT=https://api.qnsi.heossi.com
export QNSI_TENANT_ID=<tenant-uuid>
```

Or create a config file at `~/.qnsi-agent/config.env`:

```env
QNSI_AGENT_ID=<agent-uuid>
QNSI_AGENT_SECRET=<64-char-hex-secret>
QNSI_ENDPOINT=https://api.qnsi.heossi.com
QNSI_TENANT_ID=<tenant-uuid>
```

### 4. Run a scan

```bash
# Run once and exit
qnsi-agent run

# Run continuously on the configured interval (default: 5 minutes)
qnsi-agent daemon
```

### 5. See the results in your inventory

The platform verifies each report's signature and holds it until a discovery run for the `host_agent` source turns it into inventory assets. Host agents need no connector configuration: a full discovery includes them whenever reports are waiting. To process reports at once:

```bash
curl -sS -X POST \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -H "x-qnsp-tenant-id: $TENANT_ID" \
  -d '{"source": "host_agent"}' \
  https://api.qnsi.heossi.com/proxy/crypto/v1/assets/discover
```

The run is asynchronous; `GET /proxy/crypto/v1/discovery/runs` shows its status. Assets then appear under `GET /proxy/crypto/v1/assets?source=host_agent`.

## Configuration Reference

| Variable             | Required | Default                                      | Description                                |
| -------------------- | -------- | -------------------------------------------- | ------------------------------------------ |
| `QNSI_AGENT_ID`      | ✅       | -                                            | Agent UUID from the QNSI portal            |
| `QNSI_AGENT_SECRET`  | ✅       | -                                            | 64-char hex secret from registration       |
| `QNSI_ENDPOINT`      | ✅       | -                                            | `https://api.qnsi.heossi.com`              |
| `QNSI_TENANT_ID`     | ✅       | -                                            | Your tenant UUID                           |
| `QNSI_SCAN_PATHS`    | ❌       | `/etc/ssl,/etc/pki,/etc/ssh,/home,/root,...` | Comma-separated paths to scan              |
| `QNSI_INTERVAL_SECS` | ❌       | `300`                                        | Report interval in daemon mode (30-86400)  |
| `QNSI_LOG_LEVEL`     | ❌       | `info`                                       | `silent`, `error`, `warn`, `info`, `debug` |
| `QNSI_HOSTNAME`      | ❌       | `os.hostname()`                              | Override the reported hostname             |

## What the Agent Discovers

| Asset Type         | Examples                                                                  |
| ------------------ | ------------------------------------------------------------------------- |
| SSH private keys   | `id_rsa`, `id_ecdsa`, `id_ed25519`, `*.key`                               |
| X.509 certificates | `*.pem`, `*.crt`, `*.cer`, `*.der`                                        |
| PKCS#12 keystores  | `*.p12`, `*.pfx`                                                          |
| JKS keystores      | `*.jks`, `*.keystore`                                                     |
| JWT signing keys   | Files matching `jwt*.pem`, `signing*.pem`                                 |
| TLS endpoints      | TLS listeners on 127.0.0.1, ports 443, 8443, 8080, 8444, 9443, 3443, 4443 |

For each asset, the agent reports: type, file path, algorithm, key size (where applicable), expiry date (for certificates), subject/issuer (for certificates), and a SHA-256 fingerprint.

### Host crypto findings

| Host crypto findings     | What is reported                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SSH host keys            | `ssh_host_*_key` (and the `.pub` when the private key is not readable): algorithm, size and OpenSSH SHA-256 fingerprint read from the public part. Private key material is never read beyond the openssh-key-v1 header and is never reported.                                                                                                                                                                                                                                                                                                                                                                         |
| Crypto configuration     | `sshd_config` (and `sshd_config.d/*.conf`) `KexAlgorithms`, `HostKeyAlgorithms`, `Ciphers`, `MACs`; OpenSSL `*.cnf` `MinProtocol`, `MaxProtocol`, `CipherString`, `Ciphersuites`, `Groups`, `Curves`, `SignatureAlgorithms`; nginx `ssl_protocols`, `ssl_ciphers`, `ssl_ecdh_curve`, `ssl_conf_command`; Apache `SSLProtocol`, `SSLCipherSuite`, `SSLOpenSSLConfCmd`. Each directive is reported verbatim with file and line. A list that uses an OpenSSH `+`/`-`/`^` modifier or a library default (`auto`, `DEFAULT`, `system`) is marked unclassifiable, because the file alone does not state the effective list. |
| Process crypto libraries | Linux only: every `libssl`, `libcrypto`, `libgnutls` and `libnss3` mapped into a running process (from `/proc/<pid>/maps`), with the version from the library's embedded version string when present, otherwise the soname, otherwise none. Processes the agent may not read are counted, not guessed.                                                                                                                                                                                                                                                                                                                |

## Running as a System Service

### systemd (Linux)

```ini
[Unit]
Description=QNSI Host Agent
After=network.target

[Service]
ExecStart=/usr/local/bin/qnsi-agent daemon
EnvironmentFile=/etc/qnsi-agent/config.env
Restart=always
RestartSec=30
User=qnsi-agent

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl enable --now qnsi-agent
```

### launchd (macOS)

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN"
  "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>io.heossi.qnsi-agent</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/local/bin/qnsi-agent</string>
    <string>daemon</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>QNSI_AGENT_ID</key>     <string>YOUR_AGENT_ID</string>
    <key>QNSI_AGENT_SECRET</key> <string>YOUR_AGENT_SECRET</string>
    <key>QNSI_ENDPOINT</key>     <string>https://api.qnsi.heossi.com</string>
    <key>QNSI_TENANT_ID</key>    <string>YOUR_TENANT_ID</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
</dict>
</plist>
```

## Agent Status Values

| Status     | Meaning                                                      |
| ---------- | ------------------------------------------------------------ |
| `active`   | Agent is registered and can submit reports                   |
| `disabled` | Agent is temporarily suspended - reports will be rejected    |
| `revoked`  | Agent access is permanently revoked - cannot be re-activated |

## Security Model

The agent authenticates each report using HMAC-SHA256:

1. The bootstrap secret is never stored in plaintext on the server. The server stores `SHA-256(secret)` as the HMAC key.
2. For each report, the agent computes: `HMAC-SHA256(SHA-256(secret), timestamp + "." + nonce + "." + SHA-256(body))`
3. The server verifies the signature, checks the timestamp is within ±300 seconds, and enforces nonce uniqueness (anti-replay).
4. Reports are rejected if the agent is `disabled` or `revoked`.

The agent secret is shown **once** at registration. If lost, rotate it via **Crypto Posture → Host Agents → Rotate Secret** or the API:

```bash
curl -sS -X POST \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "x-qnsp-tenant-id: $TENANT_ID" \
  https://api.qnsi.heossi.com/proxy/crypto/v1/agents/<agent-id>/rotate
```

## Private-network discovery

Network discovery runs only when you give the agent an explicit allowlist. It is meant to be run by you from a host inside your own network; it never scans anything outside the allowlist.

| Variable                   | Default | Range     | Description                                                                                                             |
| -------------------------- | ------- | --------- | ----------------------------------------------------------------------------------------------------------------------- |
| `QNSI_NETWORK_TARGETS`     | unset   | -         | Comma-separated IPv4 addresses, IPv4 CIDRs, IPv6 addresses or hostnames. Unset disables network discovery.              |
| `QNSI_NETWORK_PORTS`       | unset   | 1-65535   | Comma-separated ports. Well-known ports map to a protocol; others are written `port/protocol` (`8443/tls`, `2222/ssh`). |
| `QNSI_NETWORK_MAX_TARGETS` | `1024`  | 1-65536   | Hard cap on targets x ports. An allowlist over the cap is refused, never truncated.                                     |
| `QNSI_NETWORK_RATE`        | `10`    | 1-1000    | New connections per second.                                                                                             |
| `QNSI_NETWORK_CONCURRENCY` | `8`     | 1-256     | Probes in flight at once.                                                                                               |
| `QNSI_NETWORK_TIMEOUT_MS`  | `5000`  | 100-60000 | Per-probe connect and read timeout.                                                                                     |

IPv6 ranges are refused; list IPv6 hosts individually.

| Protocol   | Default ports                       | What the probe does                                                                                                     |
| ---------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `tls`      | 443, 465, 636, 993, 995, 2083, 8443 | Direct TLS handshake offering ML-KEM hybrid and classical groups. RDP (3389) is not probed.                             |
| `smtp`     | 25, 587                             | EHLO, then STARTTLS (RFC 3207)                                                                                          |
| `imap`     | 143                                 | CAPABILITY, then STARTTLS                                                                                               |
| `pop3`     | 110                                 | STLS                                                                                                                    |
| `ldap`     | 389                                 | StartTLS extended operation (OID 1.3.6.1.4.1.1466.20037)                                                                |
| `postgres` | 5432                                | SSLRequest                                                                                                              |
| `mysql`    | 3306                                | Server handshake, then the CLIENT_SSL SSLRequest                                                                        |
| `ssh`      | 22                                  | Banner and KEXINIT exchange, one key exchange per host key type to read every host key. No authentication is attempted. |
| `ike`      | 500 (UDP)                           | IKEv2 IKE_SA_INIT offering ML-KEM (RFC 9370 additional key exchange) and classical groups. No IKE_AUTH.                 |

Each TLS or STARTTLS finding records the negotiated protocol version, cipher suite, key-exchange group (as reported by the handshake) and the server's certificate chain (subject, issuer, key algorithm and size, signature algorithm, validity, SHA-256 fingerprint). SSH findings record the server's full KEXINIT lists, the negotiated key exchange and every host key with its fingerprint. IKE findings record the chosen ENCR, PRF, INTEG, KE and additional KE transforms.

Nothing is inferred. An endpoint that refuses, times out or does not answer is reported as unreachable and never becomes an inventory finding; a server that declines the upgrade is reported as offering no encryption; a malformed answer is reported as a protocol error.

`qnsi-agent network` runs the allowlist once and prints the result as JSON without submitting anything. When the allowlist variables are set, `run` and `daemon` also probe the allowlist and submit the observed endpoints with the host scan, attributed to the agent that observed them.

## CLI Commands

```
qnsi-agent run         Scan the host and submit a report, then exit
qnsi-agent daemon      Run continuously on the configured interval
qnsi-agent configure   Interactive setup wizard
qnsi-agent network     Probe the network allowlist once and print JSON (submits nothing)
qnsi-agent status      Print current configuration (no secrets printed)
qnsi-agent version     Print version
qnsi-agent help        Print help
```

## Troubleshooting

**`Invalid agent configuration`** - One or more required environment variables are missing or invalid. Run `qnsi-agent status` to see the current config (secrets are not printed).

**`Report rejected (401)`** - The agent secret is wrong or the agent ID does not exist. Re-register or rotate the secret.

**`Report rejected (403)`** - The `host-agent-ingestion` feature is not enabled for your tenant, or the agent belongs to a different tenant.

**`Agent is not active`** - The agent has been `disabled` or `revoked`. Re-enable it in the portal or register a new agent.

**`Nonce already used (replay detected)`** - The same request was submitted twice within 10 minutes. This is a no-op - the first submission was accepted.

**`Timestamp outside acceptable range`** - The system clock on the agent host is more than 5 minutes out of sync. Sync the clock with NTP.
