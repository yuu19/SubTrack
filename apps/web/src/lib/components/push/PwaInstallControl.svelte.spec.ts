import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import PwaInstallControl from './PwaInstallControl.svelte';
import { capturePwaInstall } from './pwa-install';
import { getPushEnvironment } from './pwa-environment';
import { getLocale } from '$lib/paraglide/runtime';

vi.mock('./pwa-environment');
vi.mock('$lib/paraglide/runtime', { spy: true });

const appleBrowser = {
	kind: 'apple-install',
	standalone: false,
	isAppleMobile: true,
	platform: 'apple-mobile'
} as const;

let stopCapture: (() => void) | undefined;

beforeEach(() => {
	localStorage.removeItem('subtrack:pwa-install-dismissed-until');
	vi.mocked(getLocale).mockReturnValue('ja');
});

afterEach(() => {
	stopCapture?.();
	stopCapture = undefined;
	vi.clearAllMocks();
});

describe('PWA install guidance', () => {
	it('explains Home Screen setup and suppresses a dismissed suggestion across mounts', async () => {
		vi.mocked(getPushEnvironment).mockReturnValue(appleBrowser);
		stopCapture = capturePwaInstall();
		render(PwaInstallControl);
		const title = page.getByText('ホーム画面に追加して、更新通知を受け取りましょう');
		await expect.element(title).toBeVisible();
		await expect
			.element(
				page.getByText(
					'ホーム画面に追加したら、SubTrackのアイコンから開き、通知を許可してください。'
				)
			)
			.toBeVisible();
		await expect.element(page.getByText('ブラウザの共有メニューを開く')).toBeVisible();
		await expect.element(page.getByText(/端末の確認画面で「許可」を選ぶ/)).toBeVisible();
		await page.getByRole('button', { name: 'インストール案内を閉じる' }).click();
		await expect.element(title).not.toBeInTheDocument();

		stopCapture();
		stopCapture = capturePwaInstall();
		await expect.element(title).not.toBeInTheDocument();
	});

	it('does not guide users back to Safari from their installed Web App', async () => {
		vi.mocked(getPushEnvironment).mockReturnValue({
			...appleBrowser,
			kind: 'ready',
			standalone: true
		});
		stopCapture = capturePwaInstall();
		render(PwaInstallControl, { variant: 'inline' });
		await expect
			.element(page.getByRole('region', { name: 'SubTrackをインストール' }))
			.not.toBeInTheDocument();
	});

	it('exposes optional install in English and hides it only after appinstalled is observed', async () => {
		vi.mocked(getLocale).mockReturnValue('en');
		vi.mocked(getPushEnvironment).mockReturnValue({
			kind: 'ready',
			standalone: false,
			isAppleMobile: false,
			platform: 'android'
		});
		stopCapture = capturePwaInstall();
		render(PwaInstallControl, { variant: 'inline' });
		const region = page.getByRole('region', { name: 'Install SubTrack' });
		const install = page.getByRole('button', { name: 'Install', exact: true });
		await expect.element(region).toBeVisible();
		await expect.element(install).not.toBeInTheDocument();

		const prompt = vi.fn(async () => undefined);
		const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
			prompt,
			userChoice: Promise.resolve({ outcome: 'accepted' })
		});
		window.dispatchEvent(event);
		expect(event.defaultPrevented).toBe(true);
		await expect.element(install).toBeVisible();
		expect(prompt).not.toHaveBeenCalled();
		await install.click();
		expect(prompt).toHaveBeenCalledTimes(1);
		await expect.element(region).toBeVisible();

		window.dispatchEvent(new Event('appinstalled'));
		await expect.element(region).not.toBeInTheDocument();
	});

	it('offers the browser menu when the native installation request fails', async () => {
		vi.mocked(getPushEnvironment).mockReturnValue({
			kind: 'ready',
			standalone: false,
			isAppleMobile: false,
			platform: 'desktop'
		});
		stopCapture = capturePwaInstall();
		render(PwaInstallControl);
		window.dispatchEvent(
			Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
				prompt: async () => {
					throw new Error('native prompt no longer available');
				},
				userChoice: Promise.resolve({ outcome: 'dismissed' })
			})
		);
		await page.getByRole('button', { name: 'インストールする' }).click();
		await expect.element(page.getByRole('status')).toHaveTextContent('ブラウザのメニュー');
	});
});
