import type { RequestHandler } from './$types';
import { forwardPublicApi } from '$lib/server/api';

export const GET: RequestHandler = (event) =>
	forwardPublicApi(event, '/subscriptions/import-template');
