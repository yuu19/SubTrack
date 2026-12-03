import type { PageServerLoad } from './$types';
import { loadFromApi, webRpc } from '$lib/server/api';

export const load = ((event) =>
	loadFromApi(webRpc(event)['admin-users'].$get())) satisfies PageServerLoad;
