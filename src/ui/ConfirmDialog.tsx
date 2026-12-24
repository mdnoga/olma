import type { FC } from 'react';
import { Box, Text, useInput } from 'ink';

export interface Confirmation {
	message: string;
	actions: Array<{ key: string; label: string; run: () => void }>;
}

export const ConfirmDialog: FC<{ confirmation: Confirmation; onClose: () => void }> = ({ confirmation, onClose }) => {
	useInput((input, key) => {
		if (key.ctrl || key.meta) return;
		if (key.escape || input === 'n') {
			onClose();
			return;
		}
		const action = confirmation.actions.find((a) => a.key === input);
		if (action) {
			onClose();
			action.run();
		}
	});

	return (
		<Box borderStyle="round" borderColor="yellow" flexDirection="column" paddingX={1}>
			<Text color="yellow">{confirmation.message}</Text>
			<Text>
				{confirmation.actions.map((a) => `[${a.key}] ${a.label}  `).join('')}[n/Esc] Cancel
			</Text>
		</Box>
	);
};
