import { anonymousLayout } from '@subtrack/schemas/anonymous-layout';
import { building } from '$app/environment';
import type { LayoutServerLoad } from './$types';
import { loadFromApi, webRpc } from '$lib/server/api';

export const load = ((event) =>
	building || event.locals.maintenanceAnonymousPage || !event.request.headers.has('cookie')
		? anonymousLayout()
		: loadFromApi(webRpc(event).layout.$get())) satisfies LayoutServerLoad;
