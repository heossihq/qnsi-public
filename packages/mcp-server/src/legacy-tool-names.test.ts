import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { acceptLegacyToolNames } from "./index.js";

/** A real MCP server and client over the SDK's in-memory transport. */
async function connected(alias: boolean) {
	const server = new McpServer({ name: "qnsi", version: "0.0.0-test" });
	server.tool("qnsi_echo", "Echo", { text: z.string() }, async ({ text }) => ({
		content: [{ type: "text", text: `echo:${text}` }],
	}));
	const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
	await server.connect(serverTransport);
	if (alias) acceptLegacyToolNames(serverTransport);
	const client = new Client({ name: "test-client", version: "0.0.0" });
	await client.connect(clientTransport);
	return client;
}

describe("acceptLegacyToolNames", () => {
	it("answers a tools/call under the pre-rename qnsp_* name with the qnsi_* tool", async () => {
		const client = await connected(true);
		const legacy = await client.callTool({ name: "qnsp_echo", arguments: { text: "a" } });
		expect(legacy.isError).not.toBe(true);
		expect(legacy.content).toEqual([{ type: "text", text: "echo:a" }]);
		const current = await client.callTool({ name: "qnsi_echo", arguments: { text: "b" } });
		expect(current.content).toEqual([{ type: "text", text: "echo:b" }]);
	});

	it("lists only the current names", async () => {
		const client = await connected(true);
		const { tools } = await client.listTools();
		expect(tools.map((tool) => tool.name)).toEqual(["qnsi_echo"]);
	});

	it("without the alias, the legacy name is unknown (the alias is what answers it)", async () => {
		const client = await connected(false);
		const result = await client.callTool({ name: "qnsp_echo", arguments: { text: "a" } });
		expect(result.isError).toBe(true);
	});

	it("leaves other names and methods to the server", async () => {
		const client = await connected(true);
		const unknown = await client.callTool({ name: "other_echo", arguments: { text: "a" } });
		expect(unknown.isError).toBe(true);
	});

	it("refuses a transport the server has not connected", () => {
		const [, serverTransport] = InMemoryTransport.createLinkedPair();
		expect(() => acceptLegacyToolNames(serverTransport)).toThrow(
			"acceptLegacyToolNames: connect the server first",
		);
	});
});
