// Text to insert for an input event. Pastes arrive as one multi-character
// string, often with a trailing newline, so drop control characters.
export function printable(input: string): string {
	// eslint-disable-next-line no-control-regex
	return input.replace(/[\x00-\x1f\x7f]/g, '');
}

export function clampIndex(index: number, length: number): number {
	return Math.max(0, Math.min(index, length - 1));
}

// The slice of a list to draw so the selected row stays on screen.
export function visibleRange(selected: number, length: number, size: number): { start: number; end: number } {
	const start = Math.max(0, Math.min(selected - Math.floor(size / 2), length - size));
	return { start, end: Math.min(length, start + size) };
}
