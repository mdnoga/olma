import { useInput, useWindowSize } from 'ink';
import { useState, useCallback, type FC } from 'react';
import { Box, Text } from 'ink';
import { maskSecret } from '../config';
import type { Confirmation } from './ConfirmDialog';
import { MoreRows } from './MoreRows';
import { clampIndex, printable, visibleRange } from './input';

interface EnvScreenProps {
	inputActive: boolean;
	onConfirm: (confirmation: Confirmation) => void;
	envVars: Record<string, string>;
	envRefs: string[];
	statusMessage: string | null;
	error: string | null;
	onSaveEnv: (env: Record<string, string>) => void;
	onBack: () => void;
	onQuit: () => void;
}

type EnvFormMode = 'list' | 'add';

export const EnvScreen: FC<EnvScreenProps> = ({
	inputActive,
	onConfirm,
	envVars,
	envRefs,
	statusMessage,
	error,
	onSaveEnv,
	onBack,
	onQuit,
}) => {
	const [rawListIndex, setListIndex] = useState(0);
	const [editingKey, setEditingKey] = useState<string | null>(null);
	const [formError, setFormError] = useState<string | null>(null);
	const { rows } = useWindowSize();
	const [formMode, setFormMode] = useState<EnvFormMode>('list');
	const [formValues, setFormValues] = useState<Record<string, string>>({ key: '', value: '' });
	const [activeField, setActiveField] = useState<'key' | 'value'>('key');

	const envEntries = Object.entries(envVars);
	const listIndex = clampIndex(rawListIndex, envEntries.length);

	const openForm = (key: string | null, value: string) => {
		setEditingKey(key);
		setFormError(null);
		setFormValues({ key: key ?? '', value });
		setActiveField(key === null ? 'key' : 'value');
		setFormMode('add');
	};

	const getResolvedValue = useCallback(
		(varName: string): string => {
			return process.env[varName] ?? envVars[varName] ?? '';
		},
		[envVars],
	);

	useInput((input, key) => {
		if (!inputActive || key.ctrl || key.meta) return;

		if (formMode === 'add') {
			if (key.escape) {
				setFormMode('list');
				return;
			}
			if (key.tab) {
				setActiveField((prev) => (prev === 'key' ? 'value' : 'key'));
				return;
			}
			if (key.return) {
				const name = formValues.key.trim();
				if (name && name !== editingKey && name in envVars) {
					setFormError(`"${name}" already exists`);
					return;
				}
				if (name) {
					const newEnv = { ...envVars };
					if (editingKey !== null && editingKey !== name) delete newEnv[editingKey];
					newEnv[name] = formValues.value;
					onSaveEnv(newEnv);
				}
				setFormMode('list');
				setFormValues({ key: '', value: '' });
				setActiveField('key');
				return;
			}
			if (key.backspace) {
				setFormValues((prev) => ({
					...prev,
					[activeField]: prev[activeField]?.slice(0, -1) ?? '',
				}));
				return;
			}
			const text = printable(input);
			if (text) {
				setFormError(null);
				setFormValues((prev) => ({
					...prev,
					[activeField]: prev[activeField] + text,
				}));
			}
			return;
		}

		if (key.upArrow) {
			setListIndex(clampIndex(listIndex - 1, envEntries.length));
		} else if (key.downArrow) {
			setListIndex(clampIndex(listIndex + 1, envEntries.length));
		} else if (key.return) {
			const entry = envEntries[listIndex];
			if (entry) openForm(entry[0], entry[1]);
		} else if (input === 'a') {
			openForm(null, '');
		} else if (input === 's') {
			onSaveEnv(envVars);
		} else if (input === 'd') {
			const entry = envEntries[listIndex];
			if (entry) {
				const [name] = entry;
				onConfirm({
					message: `Delete "${name}" from .env? This is written immediately.`,
					actions: [
						{
							key: 'y',
							label: 'Delete',
							run: () => onSaveEnv(Object.fromEntries(envEntries.filter(([k]) => k !== name))),
						},
					],
				});
			}
		} else if (input === 'q') {
			onQuit();
		} else if (input === 'b' || key.escape) {
			onBack();
		}
	});

	// About 30 lines of surrounding UI and 7 per variable.
	const { start, end } = visibleRange(listIndex, envEntries.length, Math.max(1, Math.floor((rows - 30) / 7)));

	const renderList = () => (
		<Box flexDirection="column" padding={1}>
			<Box borderStyle="round" borderColor="blue" flexDirection="column" padding={1} marginBottom={1}>
				<Text bold color="blue">  Environment Variables (.env) </Text>
			</Box>

			<Box marginBottom={1} paddingX={2}>
				<Text color="yellow">
					Note: OpenCode does not read this file. For {'{env:NAME}'} to work there, also set the variable in
					the shell you start OpenCode from. OLMA itself uses these values for discovery and health checks.
				</Text>
			</Box>

			{statusMessage && (
				<Box marginBottom={1}>
					<Text color="green">✓ {statusMessage}</Text>
				</Box>
			)}

			{error && (
				<Box marginBottom={1}>
					<Text color="red">⚠ {error}</Text>
				</Box>
			)}

			{envRefs.length > 0 && (
				<Box flexDirection="column" padding={1} marginBottom={1}>
					<Text bold color="gray">  Referenced in config: </Text>
					{envRefs.map((ref) => {
						const resolved = getResolvedValue(ref);
						return (
							<Text key={ref} color="gray">
								{'  {env:'}{ref}
								{'}'} — {resolved ? maskSecret(resolved) : <Text color="red"> not set</Text>}
							</Text>
						);
					})}
				</Box>
			)}

			<MoreRows direction="↑" count={start} />
			{envEntries.length === 0 ? (
				<Box padding={1} marginBottom={1}>
					<Text color="gray">  No environment variables configured.</Text>
					<Text color="gray">  Press 'a' to add one.</Text>
				</Box>
			) : (
				envEntries.slice(start, end).map(([key, value]) => {
					const isSelected = key === envEntries[listIndex]?.[0];
					const isReferenced = envRefs.includes(key);
					return (
						<Box
							key={key}
							borderStyle={isSelected ? 'bold' : 'round'}
							borderColor={isSelected ? 'cyan' : isReferenced ? 'yellow' : 'gray'}
							flexDirection="column"
							padding={1}
							marginBottom={1}
						>
							<Text bold color={isSelected ? 'cyan' : 'white'}>
								{' '}
								{key}
								{isReferenced && <Text color="yellow">  ⚡ referenced</Text>}
							</Text>
							<Text color="gray">  {maskSecret(value ?? '')}</Text>
						</Box>
					);
				})
			)}
			<MoreRows direction="↓" count={envEntries.length - end} />

			<Box borderStyle="round" borderColor="gray" flexDirection="column" padding={1} marginTop={1}>
				<Text bold color="gray">  Controls </Text>
				<Box flexDirection="column" marginTop={1} paddingLeft={2}>
					<Text color="white">  [↑/↓] Navigate</Text>
					<Text color="white">  [Enter] Edit</Text>
					<Text color="white">  [a] Add new var</Text>
					<Text color="white">  [d] Delete selected</Text>
					<Text color={envVars && Object.keys(envVars).length > 0 ? 'yellow' : 'white'}>
						{'  [s] Save .env'}
					</Text>
					<Text color="white">  [q] Quit</Text>
					<Text color="white">  [b] Back</Text>
				</Box>
			</Box>
		</Box>
	);

	const renderForm = () => (
		<Box flexDirection="column" padding={1}>
			<Box borderStyle="round" borderColor="cyan" flexDirection="column" padding={1} marginBottom={1}>
				<Text bold color="cyan">
					{' '}
					{editingKey !== null ? 'Edit' : 'Add'} Environment Variable
				</Text>
			</Box>

			<Box flexDirection="column" padding={1}>
				<Box flexDirection="column" padding={1}>
					<Text color={activeField === 'key' ? 'cyan' : 'gray'}>  Variable Name</Text>
					<Box flexDirection="row" alignItems="flex-end">
						<Text color="white">    </Text>
						<Text color={activeField === 'key' ? 'white' : 'gray'}>
							{formValues.key || (activeField === 'key' ? '' : '—')}
						</Text>
						{activeField === 'key' && <Text backgroundColor="white" color="black">{' '}</Text>}
					</Box>
				</Box>

				<Box flexDirection="column" padding={1}>
					<Text color={activeField === 'value' ? 'cyan' : 'gray'}>  Value</Text>
					<Box flexDirection="row" alignItems="flex-end">
						<Text color="white">    </Text>
						<Text color={activeField === 'value' ? 'white' : 'gray'}>
							{formValues.value || (activeField === 'value' ? '' : '—')}
						</Text>
						{activeField === 'value' && <Text backgroundColor="white" color="black">{' '}</Text>}
					</Box>
				</Box>
			</Box>

			{formError && <Text color="red">  ⚠ {formError}</Text>}

			<Box borderStyle="round" borderColor="gray" flexDirection="column" padding={1} marginTop={1}>
				<Text bold color="gray">  Form Controls </Text>
				<Box flexDirection="column" marginTop={1} paddingLeft={2}>
					<Text color="white">  [Tab] Switch field</Text>
					<Text color="white">  [Enter] Confirm</Text>
					<Text color="white">  [Esc] Cancel</Text>
				</Box>
			</Box>
		</Box>
	);

	return formMode === 'list' ? renderList() : renderForm();
};
