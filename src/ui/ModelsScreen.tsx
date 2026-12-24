import { useInput, useWindowSize } from 'ink';
import { useState, type FC } from 'react';
import { Box, Text } from 'ink';
import { getProviders, getProviderModels, getProviderBaseURL, buildModelList, getModelToolSupport } from '../config';
import type { OpencodeConfig, Screen, DiscoveredModel } from '../types';
import type { Confirmation } from './ConfirmDialog';
import { MoreRows } from './MoreRows';
import { clampIndex, printable, visibleRange } from './input';

interface ModelsScreenProps {
	config: OpencodeConfig;
	inputActive: boolean;
	onConfirm: (confirmation: Confirmation) => void;
	onCancelDiscovery: () => void;
	selectedProvider: string | null;
	setScreen: (s: Screen) => void;
	unsavedChanges: boolean;
	providerLoading: boolean;
	discoveredModels: DiscoveredModel[];
	error: string | null;
	statusMessage: string | null;
	onDiscoverModels: (providerId: string) => void;
	onAddModel: (
		providerId: string,
		modelId: string,
		discovered: DiscoveredModel,
		params: { name?: string; tools?: boolean; context?: number; output?: number },
	) => void;
	onRemoveModel: (providerId: string, modelId: string) => void;
	onRemoveModels: (providerId: string, modelIds: string[]) => void;
	onSave: () => void;
	onBack: () => void;
	onQuit: () => void;
}

type ModelFormMode = 'list' | 'add';

const FORM_FIELDS = [
	{ key: 'name', label: 'Display Name', type: 'text' as const },
	{ key: 'tools', label: 'Tools Support', type: 'toggle' as const },
	{ key: 'context', label: 'Context Limit', type: 'number' as const },
	{ key: 'output', label: 'Output Limit', type: 'number' as const },
];

export const ModelsScreen: FC<ModelsScreenProps> = ({
	config,
	inputActive,
	onConfirm,
	onCancelDiscovery,
	selectedProvider,
	unsavedChanges,
	providerLoading,
	discoveredModels,
	error,
	statusMessage,
	onDiscoverModels,
	onAddModel,
	onRemoveModel,
	onRemoveModels,
 	onSave,
 	onBack,
 	onQuit,
 }) => {
	const [formMode, setFormMode] = useState<ModelFormMode>('list');
	const [rawListIndex, setListIndex] = useState(0);
	const { rows } = useWindowSize();
	const [formValues, setFormValues] = useState<Record<string, string>>({});
	const [activeField, setActiveField] = useState(0);
	const [toolsSupported, setToolsSupported] = useState(true);

	const providers = getProviders(config);
	const providerId = selectedProvider ?? Object.keys(providers)[0] ?? '';
	const provider = providers[providerId];
	const providerName = provider?.name ?? providerId ?? 'unknown';
	const providerBaseURL = getProviderBaseURL(provider ?? {}) ?? 'not configured';
	const modelMap = getProviderModels(config, providerId);

	const modelList = buildModelList(discoveredModels, modelMap);
	// Staleness is only meaningful once discovery has returned data;
	// otherwise every configured model would look "not on server".
	const hasDiscovered = discoveredModels.length > 0;
	const staleEntries = hasDiscovered ? modelList.filter((e) => !e.onServer && e.inConfig) : [];
	const listIndex = clampIndex(rawListIndex, modelList.length);

	const openForm = (entry: (typeof modelList)[number]) => {
		onCancelDiscovery();
		setFormValues({ name: entry.name, context: '', output: '' });
		setToolsSupported(true);
		setActiveField(0);
		setFormMode('add');
	};

	const confirmRemove = (modelId: string) =>
		onConfirm({
			message: `Remove model "${modelId}" and its settings from the config?`,
			actions: [{ key: 'y', label: 'Remove', run: () => onRemoveModel(providerId, modelId) }],
		});

	useInput((input, key) => {
		if (!inputActive) return;
		if (formMode === 'add') {
			if (key.ctrl || key.meta) return;
			if (key.escape) {
				setFormMode('list');
				return;
			}
			if (key.tab) {
				setActiveField((prev) => (prev + 1) % FORM_FIELDS.length);
				return;
			}
			if (key.return) {
				const model = modelList[listIndex]?.discovered;
				if (model) {
					onAddModel(providerId, model.id, model, {
						name: formValues.name || undefined,
						tools: toolsSupported,
						context: formValues.context ? parseInt(formValues.context, 10) : undefined,
						output: formValues.output ? parseInt(formValues.output, 10) : undefined,
					});
					setFormMode('list');
					setFormValues({});
				}
				return;
			}
			if (key.backspace) {
				const fieldKey = FORM_FIELDS[activeField].key;
				if (FORM_FIELDS[activeField].type !== 'toggle') {
					setFormValues((prev) => ({
						...prev,
						[fieldKey]: prev[fieldKey]?.slice(0, -1) ?? '',
					}));
				}
				return;
			}
			const field = FORM_FIELDS[activeField];
			if (field.type === 'toggle') {
				if ([' ', 't', 'y', 'T', 'Y'].includes(input)) {
					setToolsSupported((prev) => !prev);
				}
				return;
			}
			const text = field.type === 'number' ? input.replace(/\D/g, '') : printable(input);
			if (text) {
				setFormValues((prev) => ({ ...prev, [field.key]: (prev[field.key] ?? '') + text }));
			}
			return;
		}

		if (key.ctrl || key.meta) return;

		if (key.upArrow) {
			setListIndex(clampIndex(listIndex - 1, modelList.length));
		} else if (key.downArrow) {
			setListIndex(clampIndex(listIndex + 1, modelList.length));
		} else if (key.return) {
			const entry = modelList[listIndex];
			if (entry?.inConfig) confirmRemove(entry.id);
			else if (entry?.discovered) openForm(entry);
		} else if (input === 'a') {
			const entry = modelList[listIndex];
			if (entry?.discovered && !entry.inConfig) openForm(entry);
		} else if (input === 'r') {
			if (providerId) {
				onDiscoverModels(providerId);
			}
		} else if (input === 'd') {
			const entry = modelList[listIndex];
			if (entry?.inConfig) confirmRemove(entry.id);
		} else if (input === 'x') {
			if (staleEntries.length > 0) {
				const ids = staleEntries.map((e) => e.id);
				onConfirm({
					message: `Remove ${ids.length} model(s) the server no longer lists?`,
					actions: [{ key: 'y', label: 'Remove', run: () => onRemoveModels(providerId, ids) }],
				});
			}
		} else if (input === 's') {
			onSave();
		} else if (input === 'q') {
			onQuit();
		} else if (input === 'b' || key.escape) {
			onBack();
		}
	});

	// One line per model; about 24 lines of surrounding UI, incl. a confirmation.
	const { start, end } = visibleRange(listIndex, modelList.length, Math.max(3, rows - 24));

	const renderDetails = () => {
		const entry = modelList[listIndex];
		if (!entry) return null;
		const tools = entry.config && getModelToolSupport(entry.config);
		const details = [
			entry.discovered?.owned_by && `Owner: ${entry.discovered.owned_by}`,
			entry.config && `Name: ${entry.config.name ?? entry.id}`,
			entry.config && `Tools: ${tools === undefined ? 'default' : tools ? 'yes' : 'no'}`,
			entry.config?.limit && `Context: ${entry.config.limit.context.toLocaleString()}`,
			entry.config?.limit && `Output: ${entry.config.limit.output.toLocaleString()}`,
		].filter(Boolean);
		return (
			<Box marginTop={1}>
				<Text color="gray" wrap="truncate-end">  {details.join('  ')}</Text>
			</Box>
		);
	};

	const renderList = () => (
		<Box flexDirection="column" padding={1}>
			<Box borderStyle="round" borderColor="blue" flexDirection="column" marginBottom={1}>
				<Text bold color="blue">  Models — {providerName} </Text>
			</Box>

			<Box flexDirection="column" marginBottom={1}>
				<Text color="gray">  Endpoint: {providerBaseURL}</Text>
			</Box>

			{error && !providerLoading && (
				<Box marginBottom={1} padding={1}>
					<Box flexDirection="column">
						<Text color="red">⚠ {error}</Text>
						<Text color="gray">  Press 'r' to retry discovery</Text>
					</Box>
				</Box>
			)}

			{statusMessage && (
				<Box marginBottom={1}>
					<Text color="green">✓ {statusMessage}</Text>
				</Box>
			)}

			{providerLoading && (
				<Box marginBottom={1}>
					<Text color="yellow">⟳ Discovering models from {providerBaseURL}...</Text>
				</Box>
			)}

			{!providerId ? (
				<Text color="gray">  No provider selected.</Text>
			) : modelList.length === 0 && !providerLoading && !error ? (
				<Box padding={1}>
					<Text color="gray">  No models discovered.</Text>
					<Text color="gray">  Press 'r' to discover models from {providerBaseURL}.</Text>
				</Box>
			) : modelList.length > 0 ? (
				<Box flexDirection="column">
					<MoreRows direction="↑" count={start} />
					{modelList.slice(start, end).map((entry) => {
						const isSelected = entry.id === modelList[listIndex]?.id;
						const isStale = hasDiscovered && entry.inConfig && !entry.onServer;
						const [color, label] = isStale
							? ['yellow', '⚠ in config, not on server']
							: entry.inConfig
								? ['green', '✓ in config']
								: ['gray', '○ not in config'];

						return (
							<Box key={entry.id} justifyContent="space-between">
								<Text bold={isSelected} color={isSelected ? 'cyan' : 'white'} wrap="truncate-end">
									{isSelected ? '› ' : '  '}
									{entry.id}
								</Text>
								<Box flexShrink={0} marginLeft={2}>
									<Text color={color}>{label}</Text>
								</Box>
							</Box>
						);
					})}
					<MoreRows direction="↓" count={modelList.length - end} />
					{renderDetails()}
				</Box>
			) : null}

			{providerLoading || modelList.length > 0 || error ? null : (
				<Box padding={1}>
					<Text color="gray">  Press 'r' to discover models.</Text>
				</Box>
			)}

			<Box borderStyle="round" borderColor="gray" flexDirection="column" paddingX={1} marginTop={1}>
				<Text>[↑/↓] Navigate  [Enter] Toggle add/remove  [a] Add  [d] Remove  [r] Refresh</Text>
				{staleEntries.length > 0 && (
					<Text color="yellow">[x] Prune {staleEntries.length} stale model(s) not on server</Text>
				)}
				<Text>
					<Text color={unsavedChanges ? 'yellow' : 'white'}>[s] Save Config{unsavedChanges ? ' (unsaved)' : ''}</Text>
					{'  [b] Back  [q] Quit'}
				</Text>
			</Box>
		</Box>
	);

	const renderForm = () => {
		const model = modelList[listIndex]?.discovered;
		if (!model) return null;

		return (
			<Box flexDirection="column" padding={1}>
				<Box borderStyle="round" borderColor="cyan" flexDirection="column" padding={1} marginBottom={1}>
					<Text bold color="cyan">  Add Model to {providerName} </Text>
					<Text color="gray">  Model ID: {model.id}</Text>
				</Box>

				<Box flexDirection="column" padding={1}>
					{FORM_FIELDS.map((field, i) => {
						const isActive = i === activeField;
						const isToggle = field.type === 'toggle';
						const value = isToggle
							? toolsSupported
								? 'yes'
								: 'no'
							: formValues[field.key] || (isActive ? '' : '');

						return (
							<Box key={field.key} flexDirection="column" padding={1}>
								<Text color={isActive ? 'cyan' : 'gray'}>  {field.label}</Text>
								<Box flexDirection="row" alignItems="flex-end">
									<Text color="white">    </Text>
									<Text color={isActive ? 'white' : 'gray'}>{value}</Text>
									{isActive && !isToggle && <Text backgroundColor="white" color="black">{' '}</Text>}
									{isActive && isToggle && (
										<Text color={toolsSupported ? 'green' : 'red'}>  [toggle]</Text>
									)}
								</Box>
							</Box>
						);
					})}
				</Box>

				<Box borderStyle="round" borderColor="gray" flexDirection="column" padding={1} marginTop={1}>
					<Text bold color="gray">  Form Controls </Text>
					<Box flexDirection="column" marginTop={1} paddingLeft={2}>
						<Text color="white">  [Tab] Next field</Text>
						<Text color="white">  [Enter] Confirm add</Text>
						<Text color="white">  [Esc] Cancel</Text>
					</Box>
				</Box>
			</Box>
		);
	};

	return formMode === 'list' ? renderList() : renderForm();
};
