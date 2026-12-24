# QNSI for Visual Studio Code

**Find the cryptography a quantum computer will break, before your auditors ask.**

QNSI scans your code for RSA, elliptic-curve and other at-risk cryptography, shows each
finding where it lives, and recommends a standardized replacement. Connect a QNSI
workspace to manage post-quantum keys and secrets without leaving the editor.

## Start in one minute

1. Install the extension and open a project.
2. Run **QNSI: Scan Workspace for Quantum-Vulnerable Cryptography**.
3. Review findings in the Problems panel, then run **QNSI: Export CBOM (CycloneDX)**.

Scanning runs on your machine. It needs no account and uploads no source code.

## What you get

### A cryptographic inventory of your code

- Detects RSA, ECDSA, ECDH, DSA, Diffie-Hellman, Curve25519, DES, RC4, MD5, SHA-1,
  undersized AES and private keys committed to the repository.
- Reports every finding with a severity, the reason and a recommended replacement.
- Exports a CycloneDX 1.6 Cryptographic Bill of Materials.
- Optionally rescans each file when you save it.

### Guidance while you type

Hover over an algorithm name to see what it is, whether it is a finalized standard, and
what to move to. Completions offer post-quantum identifiers.

### Post-quantum keys and secrets

With a QNSI workspace connected:

- Create, list and rotate keys using ML-KEM (FIPS 203), ML-DSA (FIPS 204), SLH-DSA
  (FIPS 205) and AES-256-GCM. FrodoKEM, FN-DSA and MAYO are available for evaluation and
  are not finalized NIST standards.
- Create secrets and copy their values when you need them.
- See your plan, your conformance runs and the post-quantum readiness of your inventory.

### Your AI agent, connected

**QNSI: Connect AI Agent (MCP)** adds the hosted QNSI server to `.vscode/mcp.json`, so
VS Code agent mode can work with keys, secrets, inventory and audit records under the
permissions of your API key.

## Connect your workspace

1. [Create a free account](https://platform.qnsi.heossi.com/sign-in?mode=sign-up). No credit card
   is required.
2. Create an API key in [QNSI Cloud](https://platform.qnsi.heossi.com/identity/tokens).
3. Run **QNSI: Sign In with API Key**.

Grant the key only the scopes you need. Conformance status requires `read:audit`. The key
is held in VS Code Secret Storage, never in settings or files.

## Settings

| Setting              | Default                       | Purpose                             |
| -------------------- | ----------------------------- | ----------------------------------- |
| `qnsi.scanOnSave`    | `false`                       | Rescan a file when it is saved      |
| `qnsi.scan.include`  | Source, certificate, config   | Files to scan                       |
| `qnsi.scan.exclude`  | Dependencies and build output | Files to skip                       |
| `qnsi.scan.maxFiles` | `2000`                        | Maximum files in one workspace scan |
| `qnsi.platformUrl`   | `https://api.qnsi.heossi.com` | QNSI API address                    |

## Good to know

- Findings come from pattern matching. Review each one; a clean scan does not prove that a
  project contains no at-risk cryptography.
- Plans and permissions are enforced by the QNSI service.
- QNSI is not FIPS 140-3 validated. Published algorithm test evidence and its limits are at
  [qnsi.heossi.com/verify/conformance](https://qnsi.heossi.com/verify/conformance).

## Resources

- [Documentation](https://docs.qnsi.heossi.com/getting-started)
- [Pricing](https://qnsi.heossi.com/pricing)
- [Security and vulnerability disclosure](https://qnsi.heossi.com/security)
- [Report an issue](https://github.com/heossihq/qnsi-public/issues)
- [Contact us](https://qnsi.heossi.com/contact)

QNSI is a product of HEOSSI (PTE.) LTD, Singapore. Licensed under Apache-2.0.
