import { authClient } from '$lib/auth-client';
import { detachDeviceBeforeSignOut } from '$lib/components/push/push-device';

export class DeviceCleanupError extends Error {
	constructor() {
		super('Could not verify removal of this device’s push subscription');
	}
}

let pending: Promise<void> | undefined;

export function signOutWithDeviceCleanup(userId: string | undefined) {
	return (pending ??= (async () => {
		if (!userId) throw new DeviceCleanupError();
		try {
			await detachDeviceBeforeSignOut(userId);
		} catch {
			throw new DeviceCleanupError();
		}
		const { error } = await authClient.signOut();
		if (error) throw new Error('Sign-out failed');
	})().finally(() => {
		pending = undefined;
	}));
}
