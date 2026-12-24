import type { FC } from 'react';
import { Text } from 'ink';

export const MoreRows: FC<{ direction: '↑' | '↓'; count: number }> = ({ direction, count }) =>
	count > 0 ? <Text color="gray">  {direction} {count} more</Text> : null;
