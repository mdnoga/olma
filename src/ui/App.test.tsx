import { afterEach, describe, expect, test } from 'bun:test';
import { KEY, sleep, startApp, startModelServer } from './test-harness';

const cleanups: Array<() => void> = [];
afterEach(() => {
	while (cleanups.length > 0) cleanups.pop()!();
});

function start(...args: Parameters<typeof startApp>) {
	const app = startApp(...args);
	cleanups.push(app.stop);
	return app;
}

function serve(...args: Parameters<typeof startModelServer>) {
	const server = startModelServer(...args);
	cleanups.push(server.stop);
	return server.url;
}

const withLocal = (baseURL: string, extra: Record<string, unknown> = {}) => ({
	'opencode.json': {
		...extra,
		provider: {
			local: {
				name: 'Local',
				options: { baseURL, timeout: 5 },
				models: { 'model-0': { id: 'model-0', name: 'Mine' } },
			},
		},
	},
});

const { enter, esc, tab, down, backspace } = KEY;

describe('provider form', () => {
	test('accepts pasted text, closes on submit and saves', async () => {
		const url = serve(1);
		const app = start();
		await app.press('p', 'a', 'pasted-id', enter, enter, enter, `${url}\n`, enter, 'sk-key', enter);
		expect(app.frame()).toContain('Providers (1)');
		await app.press('s');
		const { provider } = app.config();
		expect(provider['pasted-id'].options).toEqual({ baseURL: url, apiKey: 'sk-key' });
	});

	test('changing the ID renames the provider and references to it', async () => {
		const url = serve(1);
		const app = start(withLocal(url, { model: 'local/model-0', disabled_providers: ['local'] }));
		await app.press('p', 'e', '2', enter, enter, enter, enter, enter, 's');
		const config = app.config();
		expect(Object.keys(config.provider)).toEqual(['local2']);
		expect(config.provider.local2).toEqual({
			name: 'Local',
			options: { baseURL: url, timeout: 5 },
			models: { 'model-0': { id: 'model-0', name: 'Mine' } },
		});
		expect(config.model).toBe('local2/model-0');
		expect(config.disabled_providers).toEqual(['local2']);
	});

	test('refuses to add a provider over an existing ID', async () => {
		const app = start(withLocal(serve(1)));
		await app.press('p', 'a', 'local', enter, enter, enter, enter, enter);
		expect(app.frame()).toContain('already exists');
		await app.press(esc);
		expect(app.frame()).toContain('1 model(s) configured');
	});

	test('pressing down on an empty list does not break selection later', async () => {
		const app = start();
		await app.press('p', down, 'a', 'foo', enter, enter, enter, enter, enter, 'd', 'y');
		expect(app.frame()).toContain('Providers (0)');
	});
});

describe('confirmations', () => {
	test('deleting a provider can be cancelled', async () => {
		const app = start(withLocal(serve(1)));
		await app.press('p', 'd');
		expect(app.frame()).toContain('Delete provider "local"');
		await app.press('n');
		expect(app.frame()).toContain('Providers (1)');
		expect(app.frame()).not.toContain('Delete provider "local"');
	});

	test('removing a configured model asks first', async () => {
		const app = start(withLocal(serve(2)));
		await app.press('d');
		await app.waitFor('Toggle add/remove');
		await app.press(enter);
		expect(app.frame()).toContain('Remove model "model-0"');
		await app.press('n');
		expect(app.frame()).toContain('✓ in config');
		await app.press(enter, 'y');
		expect(app.frame()).not.toContain('✓ in config');
	});

	test('quitting with unsaved changes asks, and Esc cancels', async () => {
		const app = start(withLocal(serve(1)));
		await app.press('p', 'd', 'y', 'q');
		expect(app.exited()).toBe(false);
		expect(app.frame()).toContain('unsaved changes');
		await app.press(esc);
		expect(app.frame()).toContain('Providers (0)');
		await app.press('q', 'y');
		await sleep(50);
		expect(app.exited()).toBe(true);
		expect(Object.keys(app.config().provider)).toEqual(['local']);
	});

	test('save and quit writes the changes', async () => {
		const app = start(withLocal(serve(1)));
		await app.press('p', 'd', 'y', 'q', 's');
		await sleep(50);
		expect(app.exited()).toBe(true);
		expect(app.config().provider).toEqual({});
	});

	test('quits immediately when nothing changed', async () => {
		const app = start();
		await app.press('q');
		await sleep(50);
		expect(app.exited()).toBe(true);
	});
});

describe('env screen', () => {
	test('survives deleting the last row twice', async () => {
		const app = start({ '.env': 'A=1\nB=2\n' });
		await app.press('e', down, 'd', 'y', 'd', 'y');
		expect(app.frame()).toContain('No environment variables');
		expect(app.env()).toBe('');
	});

	test('survives pressing down on an empty list, then adding and editing', async () => {
		const app = start();
		await app.press('e', down, 'a', 'KEY', tab, 'pasted-value', enter, enter, backspace, enter);
		expect(app.env()).toBe('KEY=pasted-valu\n');
	});

	test('renaming a variable does not leave the old one behind', async () => {
		const app = start({ '.env': 'OLD=1\n' });
		await app.press('e', enter, tab, '2', enter);
		expect(app.env()).toBe('OLD2=1\n');
	});

	test('says OpenCode does not read the .env file', async () => {
		const app = start();
		await app.press('e');
		expect(app.frame()).toContain('OpenCode does not read this file');
	});
});

describe('model discovery', () => {
	test('a late response does not pull the user out of another screen', async () => {
		const app = start(withLocal(serve(2, 200)));
		await app.press('d', 'e', 'a', 'NEWKEY');
		await sleep(400);
		expect(app.frame()).toContain('NEWKEY');
	});

	test('a late response does not close a form on the same screen', async () => {
		const app = start(withLocal(serve(2, 200)));
		await app.press('p', 'r', 'a', 'typing');
		await sleep(400);
		expect(app.frame()).toContain('Add Provider');
	});

	test('keeps the selected model visible in a long list', async () => {
		const rows = 40;
		const app = start(withLocal(serve(30)), rows);
		await app.press('d');
		await app.waitFor('Toggle add/remove');
		expect(app.frame().split('\n').length).toBeLessThanOrEqual(rows);
		expect(app.frame()).toContain('› model-0');
		await app.press(...Array<string>(29).fill(down));
		expect(app.frame()).toContain('› model-29');
		expect(app.frame().split('\n').length).toBeLessThanOrEqual(rows);
	});
});

describe('saving', () => {
	test('saving without changes adds no backup, and backups are capped', async () => {
		const app = start(withLocal(serve(1)));
		await app.press('s', 's');
		const backups = () => app.files().filter((f) => f.includes('backup'));
		const afterFirst = backups().length;
		await app.press('s', 's');
		expect(backups().length).toBe(afterFirst);
		expect(afterFirst).toBeLessThanOrEqual(1);
	});

	test('a new status message gets its full display time', async () => {
		const app = start(withLocal(serve(1)));
		await app.press('s');
		await sleep(2000);
		await app.press('p', 'd', 'y');
		await sleep(1500);
		expect(app.frame()).toContain('deleted');
	}, 8000);
});
