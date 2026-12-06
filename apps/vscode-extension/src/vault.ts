import * as vscode from "vscode";
import { withClient } from "./client";
import { logError } from "./output";

export interface SecretRef {
	readonly id: string;
	readonly name: string;
}

function str(o: Record<string, unknown>, ...keys: string[]): string | undefined {
	for (const k of keys) {
		const v = o[k];
		if (typeof v === "string" && v.length > 0) {
			return v;
		}
	}
	return undefined;
}

/** The workspace's vault secrets: names and ids only, never values. */
export class VaultTreeProvider implements vscode.TreeDataProvider<SecretRef> {
	private rows: SecretRef[] = [];
	private readonly emitter = new vscode.EventEmitter<void>();
	readonly onDidChangeTreeData = this.emitter.event;

	constructor(private readonly context: vscode.ExtensionContext) {}

	async refresh(): Promise<void> {
		try {
			const rows = await withClient(this.context, async (client) => {
				const listed = (await client.vault.listSecrets()) as {
					secrets?: Array<Record<string, unknown>>;
				};
				return (listed.secrets ?? []).flatMap((secret): SecretRef[] => {
					const id = str(secret, "id");
					return id ? [{ id, name: str(secret, "name") ?? id }] : [];
				});
			});
			this.rows = rows ?? [];
		} catch (err) {
			logError("vault listSecrets", err);
			void vscode.window.showErrorMessage(
				`QNSI: could not list vault secrets - ${err instanceof Error ? err.message : String(err)}`,
			);
		}
		this.emitter.fire();
	}

	getChildren(): SecretRef[] {
		return this.rows;
	}

	getTreeItem(ref: SecretRef): vscode.TreeItem {
		const item = new vscode.TreeItem(ref.name || ref.id, vscode.TreeItemCollapsibleState.None);
		item.description = ref.id;
		item.contextValue = "qnsiSecret";
		item.iconPath = new vscode.ThemeIcon("lock");
		item.tooltip = `Vault secret ${ref.id}`;
		return item;
	}
}

export async function createSecretCommand(
	context: vscode.ExtensionContext,
	tree: VaultTreeProvider,
): Promise<void> {
	const name = await vscode.window.showInputBox({
		title: "Create Vault Secret - name",
		prompt: "A label for the secret",
		ignoreFocusOut: true,
	});
	if (!name) {
		return;
	}
	const value = await vscode.window.showInputBox({
		title: "Create Vault Secret - value",
		prompt: "The secret value (PQC-encrypted at rest in the vault)",
		password: true,
		ignoreFocusOut: true,
	});
	if (value === undefined) {
		return;
	}
	await withClient(context, async (client) => {
		try {
			const payloadB64 = Buffer.from(value, "utf8").toString("base64");
			const created = (await client.vault.createSecret({ name, payloadB64 })) as Record<
				string,
				unknown
			>;
			const id = str(created, "secretId", "id") ?? "(created)";
			await tree.refresh();
			void vscode.window.showInformationMessage(`QNSI: created vault secret "${name}" (${id}).`);
		} catch (err) {
			logError("vault createSecret", err);
			void vscode.window.showErrorMessage(
				`QNSI: create secret failed - ${err instanceof Error ? err.message : String(err)}`,
			);
		}
	});
}

export async function revealSecretCommand(
	context: vscode.ExtensionContext,
	ref: SecretRef | undefined,
): Promise<void> {
	if (!ref?.id) {
		return;
	}
	await withClient(context, async (client) => {
		try {
			const { value } = await client.vault.getSecretValue(ref.id);
			await vscode.env.clipboard.writeText(value);
			void vscode.window.showInformationMessage(
				`QNSI: value of "${ref.name}" copied to clipboard.`,
			);
		} catch (err) {
			logError("vault getSecret", err);
			void vscode.window.showErrorMessage(
				`QNSI: reveal failed - ${err instanceof Error ? err.message : String(err)}`,
			);
		}
	});
}
