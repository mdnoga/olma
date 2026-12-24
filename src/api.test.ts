import { expect, test } from 'bun:test';
import { checkProviderHealth, discoverModels } from './api';

// Accepts connections but never answers, like a hung model server.
function hangingServer() {
	const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Promise<Response>(() => {}) });
	return { url: `http://127.0.0.1:${server.port}/v1`, stop: () => server.stop(true) };
}

test('discovery gives up on a server that never responds', async () => {
	const server = hangingServer();
	try {
		await expect(discoverModels(server.url, undefined, { timeoutMs: 100 })).rejects.toThrow('timed out');
	} finally {
		server.stop();
	}
}, 2000);

test('health check reports a timeout in plain words', async () => {
	const server = hangingServer();
	try {
		const health = await checkProviderHealth(server.url, undefined, 100);
		expect(health.reachable).toBe(false);
		expect(health.error).toContain('timed out');
	} finally {
		server.stop();
	}
}, 2000);
