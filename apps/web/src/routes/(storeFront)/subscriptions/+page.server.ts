import type { Actions, PageServerLoad } from './$types';
import { loadFromApi, webRpc, actionFromApi } from '$lib/server/api';

export const load = ((event) =>
	loadFromApi(webRpc(event).subscriptions.$get())) satisfies PageServerLoad;

export const actions = {
	create: (event) => actionFromApi(webRpc(event, true).subscriptions.create.$post()),
	update: (event) => actionFromApi(webRpc(event, true).subscriptions.update.$post()),
	cancel: (event) => actionFromApi(webRpc(event, true).subscriptions.cancel.$post()),
	reactivate: (event) => actionFromApi(webRpc(event, true).subscriptions.reactivate.$post()),
	delete: (event) => actionFromApi(webRpc(event, true).subscriptions.delete.$post())
} satisfies Actions;
