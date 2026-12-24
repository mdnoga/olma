import { mkdtempSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { render } from 'ink';
import { getConfigDir } from '../config';
import { App } from './App';

export const KEY = { enter: '\r', esc: '\x1b', tab: '\t', down: '\x1b[B', up: '\x1b[A', backspace: '\x7f' };

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Renders the real App against a throwaway config directory and fake terminal.
export function startApp(files: Record<string, unknown> = {}, rows = 60) {
	const dir = mkdtempSync(join(tmpdir(), 'olma-ui-test-'));
	process.env.OLMA_CONFIG_DIR = dir;
	if (getConfigDir() !== dir) throw new Error('Refusing to run against the real config directory');
	for (const [name, content] of Object.entries({ 'opencode.json': {}, ...files })) {
		writeFileSync(join(dir, name), typeof content === 'string' ? content : JSON.stringify(content));
	}

	let frame = '';
	const stdout = Object.assign(
		new Writable({
			write(chunk, _encoding, done) {
				frame = String(chunk);
				done();
			},
		}),
		{ columns: 110, rows, isTTY: false },
	);
	const stdin = Object.assign(new PassThrough(), {
		isTTY: true,
		setRawMode() {},
		ref() {},
		unref() {},
	});

	let exited = false;
	const app = render(<App />, {
		stdout: stdout as unknown as NodeJS.WriteStream,
		stdin: stdin as unknown as NodeJS.ReadStream,
		debug: true,
		patchConsole: false,
	});
	app.waitUntilExit().then(
		() => (exited = true),
		() => (exited = true),
	);

	// Keys sent before the home screen mounts would be lost.
	let ready = false;
	const waitUntilReady = async () => {
		while (!ready) {
			await sleep(10);
			ready = frame.includes('Quick Actions');
		}
		await sleep(10);
	};

	return {
		frame: () => frame,
		exited: () => exited,
		press: async (...keys: string[]) => {
			if (!ready) await waitUntilReady();
			for (const key of keys) {
				stdin.write(key);
				// Ink holds a lone Esc briefly to see whether a sequence follows.
				await sleep(key === KEY.esc ? 60 : 15);
			}
		},
		waitFor: async (text: string, timeoutMs = 2000) => {
			const deadline = Date.now() + timeoutMs;
			while (!frame.includes(text)) {
				if (Date.now() > deadline) throw new Error(`Timed out waiting for "${text}" in:\n${frame}`);
				await sleep(10);
			}
		},
		config: () => JSON.parse(readFileSync(join(dir, 'opencode.json'), 'utf-8')),
		env: () => readFileSync(join(dir, '.env'), 'utf-8'),
		files: () => readdirSync(dir),
		stop: () => {
			app.unmount();
			delete process.env.OLMA_CONFIG_DIR;
		},
	};
}

export function startModelServer(count: number, delayMs = 0) {
	const server = Bun.serve({
		port: 0,
		hostname: '127.0.0.1',
		fetch: async () => {
			if (delayMs) await sleep(delayMs);
			return Response.json({ data: Array.from({ length: count }, (_, i) => ({ id: `model-${i}`, owned_by: 'mock' })) });
		},
	});
	return { url: `http://127.0.0.1:${server.port}/v1`, stop: () => server.stop(true) };
}
