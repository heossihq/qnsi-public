import { createRequire } from "node:module";

/**
 * The version this server ACTUALLY is, read from its own package.json.
 *
 * It was hand-typed as "0.1.0" while the package was 0.1.6 - so `initialize` told every AI
 * client the wrong version, and nothing could catch it because a hand-typed number agrees
 * with nothing by construction. (The Python SDK had the identical drift: one package
 * carrying three different versions. See .claude/rules/sdk-wire-contract.md.)
 */
export const PACKAGE_VERSION: string = (() => {
	try {
		const require = createRequire(import.meta.url);
		const pkg = require("../package.json") as { version?: string };
		return pkg.version ?? "0.0.0+unknown";
	} catch {
		return "0.0.0+unknown";
	}
})();
