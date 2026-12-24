import { join, dirname, basename } from 'node:path';
import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync, chmodSync, readdirSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import type { OpencodeConfig, ProviderConfig, ProviderOptions, ModelConfig, DiscoveredModel } from './types';

// Read on every call so tests can point OLMA at a throwaway directory.
export function getConfigDir(): string {
	return process.env.OLMA_CONFIG_DIR || join(homedir(), '.config', 'opencode');
}

export function getConfigPath(dir = getConfigDir()): string {
	return join(dir, 'opencode.json');
}

export function getConfigPathJsonc(dir = getConfigDir()): string {
	return join(dir, 'opencode.jsonc');
}

// The file OpenCode actually reads: `.jsonc` wins when both exist, so saves
// must go there too or they'd be shadowed on the next load.
export function getActiveConfigPath(dir = getConfigDir()): string {
	const jsoncPath = getConfigPathJsonc(dir);
	return existsSync(jsoncPath) ? jsoncPath : getConfigPath(dir);
}

export function loadConfig(dir = getConfigDir()): OpencodeConfig {
	const path = getActiveConfigPath(dir);
	if (!existsSync(path)) {
		return { $schema: 'https://opencode.ai/config.json' };
	}

	const content = readFileSync(path, 'utf-8');
	return migrateLegacyTools(parseJsonc(content));
}

// Older OLMA versions wrote `tools` on v1 models, a key OpenCode ignores;
// `tool_call` is the one it reads.
function migrateLegacyTools(config: OpencodeConfig): OpencodeConfig {
	if (isConfigV2(config)) return config;
	let result = config;
	for (const [providerId, provider] of Object.entries(getProviders(config))) {
		if (!Object.values(provider.models ?? {}).some((m) => typeof m.tools === 'boolean')) continue;
		result = withProviderModels(result, providerId, (models) =>
			Object.fromEntries(
				Object.entries(models).map(([id, { tools, ...model }]) => [
					id,
					tools === undefined ? model : { ...model, tool_call: model.tool_call ?? tools },
				]),
			),
		);
	}
	return result;
}

function serializeConfig(config: OpencodeConfig): string {
	return JSON.stringify(config, null, 2) + '\n';
}

// Note: saving a `.jsonc` file drops its comments; backupConfig keeps the original.
export function saveConfig(config: OpencodeConfig, dir = getConfigDir()): void {
	const path = getActiveConfigPath(dir);
	const parent = dirname(path);
	if (!existsSync(parent)) {
		mkdirSync(parent, { recursive: true });
	}
	writeFileSync(path, serializeConfig(config), 'utf-8');
}

export function backupConfig(dir = getConfigDir()): string | null {
	const source = getActiveConfigPath(dir);
	if (!existsSync(source)) return null;

	const backupPath = `${source}.backup.olma-${Date.now()}`;
	copyFileSync(source, backupPath);
	chmodSync(backupPath, 0o600); // may contain API keys
	pruneBackups(source);
	return backupPath;
}

const MAX_BACKUPS = 10;

// Only touches `.backup.olma-*` files: backups with the older `.backup.<time>`
// name predate this limit and are left for the user to remove.
function pruneBackups(source: string): void {
	const prefix = `${basename(source)}.backup.olma-`;
	const backups = readdirSync(dirname(source))
		.filter((name) => name.startsWith(prefix) && /^\d+$/.test(name.slice(prefix.length)))
		.sort((a, b) => Number(b.slice(prefix.length)) - Number(a.slice(prefix.length)));
	for (const name of backups.slice(MAX_BACKUPS)) {
		unlinkSync(join(dirname(source), name));
	}
}

// Backs up first, and does nothing when the file already has this content.
export function saveConfigWithBackup(config: OpencodeConfig, dir = getConfigDir()): void {
	const path = getActiveConfigPath(dir);
	if (existsSync(path) && readFileSync(path, 'utf-8') === serializeConfig(config)) return;
	backupConfig(dir);
	saveConfig(config, dir);
}

export function getProviders(config: OpencodeConfig): Record<string, ProviderConfig> {
	if (config.providers) return config.providers;
	if (config.provider) return config.provider;
	return {};
}

// Immutable updates: return a new config instead of mutating React state.
export function withProvider(
	config: OpencodeConfig,
	providerId: string,
	provider: ProviderConfig | undefined,
): OpencodeConfig {
	const providers = { ...getProviders(config) };
	if (provider === undefined) {
		delete providers[providerId];
	} else {
		providers[providerId] = provider;
	}
	return isConfigV2(config) ? { ...config, providers } : { ...config, provider: providers };
}

export function withProviderModels(
	config: OpencodeConfig,
	providerId: string,
	update: (models: Record<string, ModelConfig>) => Record<string, ModelConfig>,
): OpencodeConfig {
	const existing = getProviders(config)[providerId] ?? {};
	return withProvider(config, providerId, {
		...existing,
		models: update({ ...existing.models }),
	});
}

// Renames a provider in place, along with everything that refers to it by ID.
export function renameProvider(config: OpencodeConfig, oldId: string, newId: string): OpencodeConfig {
	const renameModel = (value: unknown) =>
		typeof value === 'string' && value.startsWith(`${oldId}/`) ? newId + value.slice(oldId.length) : value;

	const result: OpencodeConfig = { ...config };
	const providers = Object.fromEntries(
		Object.entries(getProviders(config)).map(([id, provider]) => [id === oldId ? newId : id, provider]),
	);
	if (isConfigV2(config)) result.providers = providers;
	else result.provider = providers;

	for (const key of ['model', 'small_model'] as const) {
		if (config[key] !== undefined) result[key] = renameModel(config[key]) as string;
	}
	for (const key of ['disabled_providers', 'enabled_providers'] as const) {
		if (config[key]) result[key] = config[key].map((id) => (id === oldId ? newId : id));
	}
	for (const key of ['agent', 'agents', 'mode', 'command', 'commands']) {
		const section = config[key];
		if (!section || typeof section !== 'object' || Array.isArray(section)) continue;
		result[key] = Object.fromEntries(
			Object.entries(section).map(([name, entry]) => [
				name,
				entry && typeof entry === 'object' && 'model' in entry
					? { ...entry, model: renameModel(entry.model) }
					: entry,
			]),
		);
	}
	return result;
}

export function getProviderModels(config: OpencodeConfig, providerId: string): Record<string, ModelConfig> {
	const providers = getProviders(config);
	return providers[providerId]?.models ?? {};
}

export function isConfigV2(config: OpencodeConfig): boolean {
	return !!config.providers;
}

// === V1/V2 format helpers ===

const ENV_REF_PATTERN = /\{env:([^}]+)\}/g;

export function getProviderBaseURL(provider: ProviderConfig): string | undefined {
	const raw = provider.options?.baseURL ?? provider.settings?.baseURL;
	return raw ? resolveEnvReferences(raw) : undefined;
}

export function getProviderApiKey(provider: ProviderConfig): string | undefined {
	const raw = provider.options?.apiKey ?? provider.settings?.apiKey;
	return raw ? resolveEnvReferences(raw) : undefined;
}

// Raw (unresolved) accessors for editing: forms must round-trip `{env:...}`
// references instead of writing resolved secrets back into the config.
export function getProviderBaseURLRaw(provider: ProviderConfig): string | undefined {
	return provider.options?.baseURL ?? provider.settings?.baseURL;
}

export function getProviderApiKeyRaw(provider: ProviderConfig): string | undefined {
	return provider.options?.apiKey ?? provider.settings?.apiKey;
}

export function getProviderPackage(provider: ProviderConfig): string | undefined {
	return provider.npm ?? provider.package;
}

export function getProviderEnvVars(config: OpencodeConfig, providerId: string): string[] {
	const providers = getProviders(config);
	return providers[providerId]?.env ?? [];
}

// === .env file support ===

export function getEnvFilePath(): string {
	return join(getConfigDir(), '.env');
}

// Parses one line; undefined for blanks, comments and anything unrecognised.
function parseEnvLine(line: string): { key: string; value: string } | undefined {
	const trimmed = line.trim();
	if (trimmed.startsWith('#')) return undefined;
	const eqIdx = trimmed.indexOf('=');
	if (eqIdx <= 0) return undefined;
	const key = trimmed.slice(0, eqIdx).replace(/^export\s+/, '').trim();
	const raw = trimmed.slice(eqIdx + 1).trim();
	const quote = raw[0];
	if (raw.length >= 2 && (quote === '"' || quote === "'") && raw.endsWith(quote)) {
		const inner = raw.slice(1, -1);
		return { key, value: quote === '"' ? inner.replace(/\\(["\\])/g, '$1') : inner };
	}
	return { key, value: raw };
}

function formatEnvLine(key: string, value: string): string {
	if (/[\s=#"'\\]/.test(value)) {
		return `${key}="${value.replace(/(["\\])/g, '\\$1')}"`;
	}
	return `${key}=${value}`;
}

export function loadEnvFile(): Record<string, string> {
	const path = getEnvFilePath();
	if (!existsSync(path)) return {};
	try {
		const env: Record<string, string> = {};
		for (const line of readFileSync(path, 'utf-8').split('\n')) {
			const entry = parseEnvLine(line);
			if (entry) env[entry.key] = entry.value;
		}
		return env;
	} catch {
		return {};
	}
}

// Edits the existing file line by line so comments, blank lines and the
// formatting of untouched variables survive.
export function saveEnvFile(env: Record<string, string>): void {
	const path = getEnvFilePath();
	const dir = dirname(path);
	if (!existsSync(dir)) {
		mkdirSync(dir, { recursive: true });
	}
	const current = loadEnvFile();
	const existing = existsSync(path) ? readFileSync(path, 'utf-8') : '';
	const lines = existing.split('\n');
	if (lines.at(-1) === '') lines.pop();

	const written = new Set<string>();
	const output: string[] = [];
	for (const line of lines) {
		const entry = parseEnvLine(line);
		if (!entry) {
			output.push(line);
			continue;
		}
		const value = env[entry.key];
		if (value === undefined) continue;
		const prefix = /^\s*export\s/.test(line) ? 'export ' : '';
		output.push(value === current[entry.key] ? line : prefix + formatEnvLine(entry.key, value));
		written.add(entry.key);
	}
	for (const [key, value] of Object.entries(env)) {
		if (!written.has(key)) output.push(formatEnvLine(key, value));
	}
	writeFileSync(path, output.map((line) => `${line}\n`).join(''), 'utf-8');
}

export function resolveEnvReferences(value: string, env?: Record<string, string>): string {
	if (!value) return value;
	let loadedEnv = env;
	return value.replace(ENV_REF_PATTERN, (_match, varName: string) => {
		loadedEnv ??= loadEnvFile();
		const resolved = loadedEnv[varName] ?? process.env[varName];
		return resolved ?? '';
	});
}

export function getEnvVarReferences(config: OpencodeConfig): string[] {
	const refs = new Set<string>();
	const providers = getProviders(config);
	for (const provider of Object.values(providers)) {
		const fields = [
			provider.options?.apiKey,
			provider.options?.baseURL,
			provider.settings?.apiKey,
			provider.settings?.baseURL,
		];
		for (const field of fields) {
			if (field) {
				const matches = field.match(ENV_REF_PATTERN);
				if (matches) {
					for (const match of matches) {
						const varName = match.replace(/\{env:([^}]+)\}/, '$1');
						refs.add(varName);
					}
				}
			}
		}
	}
	return Array.from(refs);
}

export function maskSecret(value: string, visibleChars = 4): string {
	if (!value || value.length <= visibleChars) {
		return '•'.repeat(Math.max(value?.length ?? 0, visibleChars));
	}
	return '•'.repeat(value.length - visibleChars) + value.slice(-visibleChars);
}

export function createProviderConfig(
	config: OpencodeConfig,
	providerId: string,
	params: {
		name?: string;
		baseURL?: string;
		apiKey?: string;
		npmPackage?: string;
		env?: string[];
	},
): ProviderConfig {
	const pkg = params.npmPackage || getDefaultPackage(config);
	const opts: Record<string, unknown> = {};
	if (params.baseURL) opts.baseURL = params.baseURL;
	if (params.apiKey) opts.apiKey = params.apiKey;

	if (isConfigV2(config)) {
		return {
			name: params.name,
			env: params.env,
			package: pkg,
			settings: opts,
		};
	}

	return {
		npm: pkg,
		name: params.name,
		options: opts as ProviderConfig['options'],
	};
}

export interface ModelListEntry {
	id: string;
	name: string;
	onServer: boolean;
	inConfig: boolean;
	discovered?: DiscoveredModel;
	config?: ModelConfig;
}

export function buildModelList(
	discovered: DiscoveredModel[],
	configured: Record<string, ModelConfig>,
): ModelListEntry[] {
	const entries: ModelListEntry[] = discovered.map((m) => ({
		id: m.id,
		name: m.name ?? m.id,
		onServer: true,
		inConfig: m.id in configured,
		discovered: m,
		config: configured[m.id],
	}));
	for (const [id, cfg] of Object.entries(configured)) {
		if (!discovered.some((m) => m.id === id)) {
			entries.push({ id, name: cfg.name ?? id, onServer: false, inConfig: true, config: cfg });
		}
	}
	return entries;
}

export function updateProviderConfig(
	config: OpencodeConfig,
	providerId: string,
	params: {
		name?: string;
		baseURL?: string;
		apiKey?: string;
		npmPackage?: string;
		env?: string[];
	},
): ProviderConfig {
	const existing = getProviders(config)[providerId];
	if (!existing) return createProviderConfig(config, providerId, params);

	// Start from what's there so fields the form doesn't manage survive
	// (models, env, headers, and options such as timeout).
	const merged: ProviderConfig = { ...existing };
	if (params.name !== undefined) merged.name = params.name || undefined;
	if (params.env !== undefined) merged.env = params.env;

	const v2 = isConfigV2(config);
	const currentPackage = getProviderPackage(existing);
	const nextPackage = params.npmPackage || (currentPackage ? getDefaultPackage(config) : undefined);
	if (params.npmPackage !== undefined && nextPackage !== currentPackage) {
		delete merged.npm;
		delete merged.package;
		merged[v2 ? 'package' : 'npm'] = nextPackage;
	}

	// The endpoint may sit under either key; keep it wherever it already is.
	const container = existing.options ? 'options' : existing.settings ? 'settings' : v2 ? 'settings' : 'options';
	const endpoint: ProviderOptions = { ...existing[container] };
	for (const key of ['baseURL', 'apiKey'] as const) {
		if (params[key]) endpoint[key] = params[key];
		else delete endpoint[key];
	}
	merged[container] = endpoint;
	return merged;
}

export function createModelConfig(
	config: OpencodeConfig,
	discovered: DiscoveredModel,
	params: {
		name?: string;
		tools?: boolean;
		context?: number;
		output?: number;
	},
): ModelConfig {
	const modelName = params.name ?? discovered.name ?? discovered.id;
	const limit: { context: number; output: number } | undefined =
		params.context || params.output
			? {
					context: params.context ?? 4096,
					output: params.output ?? 1024,
				}
			: undefined;

	if (isConfigV2(config)) {
		return {
			modelID: discovered.id,
			name: modelName,
			...(params.tools !== undefined
				? {
						capabilities: {
							tools: params.tools,
							input: ['text'] as const,
							output: ['text'] as const,
						},
					}
				: {}),
			...(limit ? { limit } : {}),
		};
	}

	return {
		id: discovered.id,
		name: modelName,
		...(params.tools !== undefined ? { tool_call: params.tools } : {}),
		...(limit ? { limit } : {}),
	};
}

// undefined when the config doesn't say, which leaves it to OpenCode's default.
export function getModelToolSupport(model: ModelConfig): boolean | undefined {
	return model.tool_call ?? model.capabilities?.tools;
}

export function getDefaultPackage(config: OpencodeConfig): string {
	if (isConfigV2(config)) {
		return 'aisdk:@ai-sdk/openai-compatible';
	}
	return '@ai-sdk/openai-compatible';
}

function parseJsonc(content: string): OpencodeConfig {
	try {
		return JSON.parse(content);
	} catch {
		const cleaned = stripJsonExtras(content);
		return JSON.parse(cleaned);
	}
}

function stripJsonExtras(content: string): string {
	let result = '';
	let inString = false;
	let inSingleLineComment = false;
	let inMultiLineComment = false;
	let i = 0;

	while (i < content.length) {
		const char = content[i];
		const next = content[i + 1];

		if (inSingleLineComment) {
			if (char === '\n') {
				inSingleLineComment = false;
				result += char;
			}
			i++;
			continue;
		}

		if (inMultiLineComment) {
			if (char === '*' && next === '/') {
				inMultiLineComment = false;
				i += 2;
				continue;
			}
			i++;
			continue;
		}

		if (inString) {
			if (char === '\\') {
				result += char + (next ?? '');
				i += 2;
				continue;
			}
			if (char === '"') {
				inString = false;
			}
			result += char;
			i++;
			continue;
		}

		if (char === '"') {
			inString = true;
			result += char;
			i++;
			continue;
		}

		if (char === '/' && next === '/') {
			inSingleLineComment = true;
			i += 2;
			continue;
		}

		if (char === '/' && next === '*') {
			inMultiLineComment = true;
			i += 2;
			continue;
		}

		result += char;
		i++;
	}

	// Strings match first, so commas inside them are left alone.
	return result.replace(/("(?:\\.|[^"\\])*")|,(?=\s*[\]}])/g, (_match, str?: string) => str ?? '');
}
