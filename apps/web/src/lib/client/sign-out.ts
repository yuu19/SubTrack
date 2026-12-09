import { authClient } from '$lib/auth-client';
import { detachDeviceBeforeSignOut } from '$lib/components/push/push-device';

export async function signOutWithDeviceCleanup(userId: string | undefined) {
	if (userId) await detachDeviceBeforeSignOut(userId);
	const { error } = await authClient.signOut();
	if (error) throw new Error('Sign-out failed');
}
