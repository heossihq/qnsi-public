module github.com/heossihq/qnsi-public/sdks/go/qnsi

go 1.27.0

toolchain go1.27.4

// liboqs-go v0.17.0 is the latest upstream release verified on 2026-12-11
// (gh api repos/open-quantum-safe/liboqs-go/releases/latest) and tracks liboqs
// C library 0.17.0.
require github.com/open-quantum-safe/liboqs-go v0.17.0
