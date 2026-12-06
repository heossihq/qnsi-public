import * as vscode from "vscode";
import { getClient, getRawAuth, NotSignedInError } from "./client";
import { logError } from "./output";

function num(o: Record<string, unknown>, key: string): number | null {
	const v = o[key];
	return typeof v === "number" && Number.isFinite(v) ? v : null;
}

export class ConformanceStatusBar {
	private readonly item: vscode.StatusBarItem;

	constructor(private readonly context: vscode.ExtensionContext) {
		this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
		this.item.text = "$(shield) QNSI";
		this.item.command = "qnsi.conformance.refresh";
		this.item.show();
	}

	async refresh(): Promise<void> {
		let client: Awaited<ReturnType<typeof getClient>>;
		try {
			client = await getClient(this.context);
		} catch (err) {
			if (err instanceof NotSignedInError) {
				this.item.text = "$(shield) QNSI: sign in";
				this.item.command = "qnsi.signIn";
				this.item.tooltip = "Sign in to QNSI";
				return;
			}
			throw err;
		}

		try {
			const activation = await client.ensureActivated();
			this.item.command = "qnsi.conformance.refresh";
			this.item.text = `$(shield) QNSI: ${activation.tier}`;
			const lines = [`Tenant: ${activation.tenantId}`, `Tier: ${activation.tier}`];
			const conf = await this.fetchConformance(activation.tenantId);
			if (conf) {
				lines.push(conf);
			}
			this.item.tooltip = lines.join("\n");
		} catch (err) {
			logError("conformance refresh", err);
			this.item.text = "$(shield) QNSI: error";
			this.item.tooltip = err instanceof Error ? err.message : String(err);
		}
	}

	/** Best-effort: the audit-service conformance stats are not in the SDK; call directly. */
	private async fetchConformance(tenantId: string): Promise<string | null> {
		try {
			const { apiKey, baseUrl } = await getRawAuth(this.context);
			const res = await fetch(
				`${baseUrl}/proxy/audit/v1/conformance/stats?tenantId=${encodeURIComponent(tenantId)}`,
				{
					headers: { authorization: `Bearer ${apiKey}`, accept: "application/json" },
					signal: AbortSignal.timeout(10_000),
				},
			);
			if (res.status === 403) {
				return "Conformance: this API key does not carry the read:audit scope";
			}
			if (!res.ok) {
				return null;
			}
			const body = (await res.json()) as { runs?: Record<string, unknown> };
			const runs = body.runs ?? {};
			const passed = num(runs, "passed");
			const failed = num(runs, "failed");
			const total = num(runs, "total");
			if (passed === null || failed === null || total === null) {
				return null;
			}
			return total === 0
				? "Conformance: no runs in the last 30 days"
				: `Conformance runs, last 30 days: ${passed} passed, ${failed} failed, ${total} total`;
		} catch (err) {
			logError("conformance stats", err);
			return null;
		}
	}

	dispose(): void {
		this.item.dispose();
	}
}
