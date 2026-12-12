import { afterEach, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import ConnectionSettings from './ConnectionSettings.svelte';

afterEach(() => vi.unstubAllGlobals());

it('shows granted operations, asks for confirmation, and updates after disconnection', async () => {
	const request = vi.fn(async (_url: string, options?: RequestInit) =>
		options?.method === 'POST'
			? new Response(null, { status: 204 })
			: Response.json({ status: 'connected', permissions: ['mcp:profile', 'mcp:create'] })
	);
	vi.stubGlobal('fetch', request);
	render(ConnectionSettings, { locale: 'ja' });
	await expect.element(page.getByRole('status')).toHaveTextContent('連携中');
	await expect.element(page.getByText('SubTrackで承認した契約候補だけを登録')).toBeVisible();
	await expect
		.element(page.getByText('契約候補を検証し、登録済み契約と照合'))
		.not.toBeInTheDocument();
	const trigger = page.getByRole('button', { name: '連携を解除', exact: true });
	await trigger.click();
	await expect.element(page.getByText(/登録済みの契約は残ります/)).toBeVisible();
	await page.getByRole('button', { name: 'キャンセル', exact: true }).click();
	expect(request.mock.calls.every(([, options]) => options?.method !== 'POST')).toBe(true);
	await trigger.click();
	await page.getByRole('dialog').getByRole('button', { name: '連携を解除', exact: true }).click();
	await expect.element(page.getByRole('status')).toHaveTextContent('連携を解除しました。');
	expect(request).toHaveBeenCalledWith(
		'/api/mcp/disconnect',
		expect.objectContaining({ method: 'POST' })
	);
});

it('explains how to reconnect when authorization is no longer usable', async () => {
	vi.stubGlobal(
		'fetch',
		vi.fn(async () => Response.json({ status: 'reconnect_required', permissions: ['mcp:preview'] }))
	);
	render(ConnectionSettings, { locale: 'en' });
	await expect.element(page.getByRole('status')).toHaveTextContent('Reconnect required');
	await expect.element(page.getByText(/start a new connection/)).toBeVisible();
	await expect.element(page.getByRole('button', { name: 'Disconnect', exact: true })).toBeVisible();
});

it('keeps the connected status and offers retry if disconnection fails', async () => {
	vi.stubGlobal(
		'fetch',
		vi.fn(async (_url: string, options?: RequestInit) =>
			options?.method === 'POST'
				? new Response(null, { status: 503 })
				: Response.json({ status: 'connected', permissions: ['mcp:profile'] })
		)
	);
	render(ConnectionSettings, { locale: 'en' });
	await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Disconnect', exact: true }).click();
	await expect
		.element(page.getByRole('alert'))
		.toHaveTextContent('Could not confirm disconnection.');
	await expect.element(page.getByRole('dialog')).toBeVisible();
	await page.getByRole('button', { name: 'Cancel', exact: true }).click();
	await expect.element(page.getByRole('status')).toHaveTextContent('Connected');
});
