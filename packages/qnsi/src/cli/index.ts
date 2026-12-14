#!/usr/bin/env node

import { loadConfig } from "./config.js";
import { buildProgram } from "./program.js";
import { resolveApiKeyTenant } from "./utils/auth.js";

const baseConfig = loadConfig();

/**
 * With an API key, the tenant resolves from the activation handshake - a customer should
 * never have to look up and export their own tenant UUID.
 *
 * Every command guards on `config.tenantId` and exits with "QNSI_TENANT_ID must be set".
 * That is fine for the service-account path (an ops operator knows the tenant), but a
 * customer holding only an API key had no way through: the CLI demanded QNSI_SERVICE_ID,
 * QNSI_SERVICE_SECRET *and* QNSI_TENANT_ID - none of which they have.
 *
 * Resolving once here, before the commands are registered, means every existing command
 * works with an API key and nothing downstream changes.
 */
const config: typeof baseConfig =
	baseConfig.apiKey && !baseConfig.tenantId
		? { ...baseConfig, tenantId: await resolveApiKeyTenant(baseConfig) }
		: baseConfig;

buildProgram(config).parse(process.argv);
