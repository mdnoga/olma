import { useState, useEffect, useCallback, useRef, type FC } from 'react';
import { Box, Text, useApp } from 'ink';
import {
	loadConfig,
	saveConfigWithBackup,
	getProviders,
	renameProvider,
	getProviderBaseURL,
	getProviderApiKey,
	getEnvVarReferences,
	loadEnvFile,
	saveEnvFile,
	createProviderConfig,
	updateProviderConfig,
	createModelConfig,
	withProvider,
	withProviderModels,
} from '../config';
import { discoverModels, logDebug } from '../api';
import type {
	OpencodeConfig,
	Screen,
	DiscoveredModel,
} from '../types';
import { HomeScreen } from './HomeScreen';
import { ProvidersScreen } from './ProvidersScreen';
import { ModelsScreen } from './ModelsScreen';
import { EnvScreen } from './EnvScreen';
import { ConfirmDialog, type Confirmation } from './ConfirmDialog';

interface ProviderFormData {
	providerId: string;
	originalId?: string;
	name: string;
	baseURL: string;
	apiKey: string;
	npmPackage: string;
}

export const App: FC = () => {
	const { exit } = useApp();

	const [config, setConfig] = useState<OpencodeConfig | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [screen, setScreen] = useState<Screen>('home');
	const [selectedProvider, setSelectedProvider] = useState<string | null>(null);
	const [selectedModel, setSelectedModel] = useState<string | null>(null);
	const [unsavedChanges, setUnsavedChanges] = useState(false);
	const [discoveredModels, setDiscoveredModels] = useState<DiscoveredModel[]>([]);
	const [providerLoading, setProviderLoading] = useState(false);
	const [statusMessage, setStatusMessage] = useState<string | null>(null);
	const [providerHealth, setProviderHealth] = useState<
		Record<string, { reachable: boolean; error?: string; modelCount?: number }>
	>({});
	const [envVars, setEnvVars] = useState<Record<string, string>>({});
	const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
	const discovery = useRef<AbortController | null>(null);

	// Called whenever the user moves on, so a late response can't change the
	// screen underneath them.
	const cancelDiscovery = useCallback(() => {
		discovery.current?.abort();
		discovery.current = null;
		setProviderLoading(false);
	}, []);

	const navigate = useCallback(
		(next: Screen) => {
			cancelDiscovery();
			setError(null);
			setScreen(next);
		},
		[cancelDiscovery],
	);

	const confirm = useCallback(
		(next: Confirmation) => {
			cancelDiscovery();
			setConfirmation(next);
		},
		[cancelDiscovery],
	);

	useEffect(() => {
		const env = loadEnvFile();
		setEnvVars(env);
	}, [config, screen]);

	useEffect(() => {
		try {
			const cfg = loadConfig();
			setConfig(cfg);
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Failed to load config');
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		if (!statusMessage) return;
		const timer = setTimeout(() => setStatusMessage(null), 3000);
		return () => clearTimeout(timer);
	}, [statusMessage]);

	const handleSave = useCallback((): boolean => {
		if (!config) return false;
		try {
			saveConfigWithBackup(config);
			setUnsavedChanges(false);
			setStatusMessage('Config saved successfully');
			return true;
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Failed to save config');
			return false;
		}
	}, [config]);

	const handleAddProvider = useCallback(
		(data: ProviderFormData) => {
			if (!config) return;
			const provider = createProviderConfig(config, data.providerId, {
				name: data.name,
				baseURL: data.baseURL,
				apiKey: data.apiKey || undefined,
				npmPackage: data.npmPackage,
			});
			setConfig(withProvider(config, data.providerId, provider));
			setUnsavedChanges(true);
			setSelectedProvider(data.providerId);
			setStatusMessage(`Provider "${data.providerId}" added — press s to save`);
		},
		[config],
	);

	const handleUpdateProvider = useCallback(
		(data: ProviderFormData) => {
			if (!config) return;
			const oldId = data.originalId ?? data.providerId;
			const base = oldId === data.providerId ? config : renameProvider(config, oldId, data.providerId);
			const provider = updateProviderConfig(base, data.providerId, {
				name: data.name,
				baseURL: data.baseURL,
				apiKey: data.apiKey || undefined,
				npmPackage: data.npmPackage,
			});
			setConfig(withProvider(base, data.providerId, provider));
			setUnsavedChanges(true);
			if (selectedProvider === oldId) setSelectedProvider(data.providerId);
			setStatusMessage(`Provider "${data.providerId}" updated — press s to save`);
		},
		[config, selectedProvider],
	);

	const handleDeleteProvider = useCallback(
		(providerId: string) => {
			if (!config) return;
			setConfig(withProvider(config, providerId, undefined));
			setUnsavedChanges(true);
			setStatusMessage(`Provider "${providerId}" deleted`);
			if (selectedProvider === providerId) {
				setSelectedProvider(null);
			}
		},
		[config, selectedProvider],
	);

	const handleAddModel = useCallback(
		(
			providerId: string,
			modelId: string,
			discovered: DiscoveredModel,
			params: { name?: string; tools?: boolean; context?: number; output?: number },
		) => {
			if (!config) return;
			const model = createModelConfig(config, discovered, {
				name: params.name,
				tools: params.tools,
				context: params.context,
				output: params.output,
			});
			setConfig(withProviderModels(config, providerId, (models) => ({ ...models, [modelId]: model })));
			setUnsavedChanges(true);
			setStatusMessage(`Model "${modelId}" added to "${providerId}"`);
		},
		[config],
	);

	const handleRemoveModel = useCallback(
		(providerId: string, modelId: string) => {
			if (!config) return;
			setConfig(
				withProviderModels(config, providerId, (models) => {
					delete models[modelId];
					return models;
				}),
			);
			setUnsavedChanges(true);
			setStatusMessage(`Model "${modelId}" removed from "${providerId}"`);
		},
		[config],
	);

	const handleRemoveModels = useCallback(
		(providerId: string, modelIds: string[]) => {
			if (!config || modelIds.length === 0) return;
			setConfig(
				withProviderModels(config, providerId, (models) => {
					for (const modelId of modelIds) {
						delete models[modelId];
					}
					return models;
				}),
			);
			setUnsavedChanges(true);
			setStatusMessage(`Removed ${modelIds.length} stale model(s) from "${providerId}"`);
		},
		[config],
	);

	const handleDiscoverModels = useCallback(
		async (providerId: string) => {
			if (!config) return;
			const providers = getProviders(config);
			const provider = providers[providerId];
			const baseURL = getProviderBaseURL(provider ?? {});
			if (!baseURL) {
				setError('Provider has no baseURL configured');
				return;
			}
			const apiKey = getProviderApiKey(provider ?? {});
			discovery.current?.abort();
			const request = new AbortController();
			discovery.current = request;
			setProviderLoading(true);
			setError(null);
			try {
				const models = await discoverModels(baseURL, apiKey, { signal: request.signal });
				if (discovery.current !== request) return;
				setDiscoveredModels(models);
				setScreen('models');
				setSelectedProvider(providerId);
				setSelectedModel(null);
				setStatusMessage(`Discovered ${models.length} model(s) from "${providerId}"`);
			} catch (err) {
				if (discovery.current !== request) return;
				setError(err instanceof Error ? err.message : 'Failed to discover models');
				setDiscoveredModels([]);
			} finally {
				if (discovery.current === request) {
					discovery.current = null;
					setProviderLoading(false);
				}
			}
		},
		[config],
	);

	const handleBack = useCallback(() => {
		if (screen === 'models' && selectedProvider) {
			navigate('providers');
			return;
		}
		if (screen === 'providers') setSelectedProvider(null);
		navigate('home');
	}, [screen, selectedProvider, navigate]);

	const handleSaveEnv = useCallback((newEnv: Record<string, string>) => {
		try {
			saveEnvFile(newEnv);
			setEnvVars(newEnv);
			setStatusMessage('Environment file saved');
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Failed to save .env');
		}
	}, []);

	const handleQuit = useCallback(() => {
		const quit = () => {
			logDebug('handleQuit: calling exit()');
			exit();
		};
		if (!unsavedChanges) {
			quit();
			return;
		}
		confirm({
			message: 'You have unsaved changes.',
			actions: [
				{ key: 's', label: 'Save and quit', run: () => handleSave() && quit() },
				{ key: 'y', label: 'Quit without saving', run: quit },
			],
		});
	}, [exit, unsavedChanges, confirm, handleSave]);

	if (loading) {
		return (
			<Box flexDirection="column" padding={2}>
				<Text>Loading OLMA...</Text>
			</Box>
		);
	}

	if (error && !config) {
		return (
			<Box flexDirection="column" padding={2}>
				<Text color="red">Error: {error}</Text>
			</Box>
		);
	}

	const ctx = {
		config: config!,
		error,
		screen,
		selectedProvider,
		selectedModel,
		setSelectedProvider,
		setScreen: navigate,
		inputActive: !confirmation,
		onConfirm: confirm,
		onCancelDiscovery: cancelDiscovery,
		unsavedChanges,
		providerLoading,
		discoveredModels,
		providerHealth,
		setProviderHealth,
		statusMessage,
		envVars,
		envRefs: config ? getEnvVarReferences(config) : [],
		onSave: handleSave,
		onSaveEnv: handleSaveEnv,
		onAddProvider: handleAddProvider,
		onUpdateProvider: handleUpdateProvider,
		onDeleteProvider: handleDeleteProvider,
		onAddModel: handleAddModel,
		onRemoveModel: handleRemoveModel,
		onRemoveModels: handleRemoveModels,
		onDiscoverModels: handleDiscoverModels,
		onBack: handleBack,
		onQuit: handleQuit,
	};

	let screenComponent: ReturnType<FC>;
	switch (screen) {
		case 'home':
			screenComponent = <HomeScreen {...ctx} />;
			break;
		case 'providers':
			screenComponent = <ProvidersScreen {...ctx} />;
			break;
		case 'models':
			screenComponent = <ModelsScreen {...ctx} />;
			break;
		case 'env':
			screenComponent = <EnvScreen {...ctx} />;
			break;
		default:
			screenComponent = <HomeScreen {...ctx} />;
	}

	return (
		<>
			{screenComponent}
			{confirmation && <ConfirmDialog confirmation={confirmation} onClose={() => setConfirmation(null)} />}
		</>
	);
};
