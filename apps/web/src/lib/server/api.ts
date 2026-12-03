import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { apiClient, readWire } from '@subtrack/api-client';

export const appendApiCookies = (event: RequestEvent, response: Response) => {
	if (!event.locals.apiCookies.length) return response;
	const headers = new Headers(response.headers);
	for (const cookie of event.locals.apiCookies) headers.append('set-cookie', cookie);
	return new Response(response.body, {
		status: response.status,
		statusText: response.statusText,
		headers
	});
};

export async function sendToApi(event: RequestEvent, request: Request) {
	const binding = event.platform?.env.API;
	const origin =
		process.env.SUBTRACK_LOCAL_API === 'true' ? process.env.SUBTRACK_API_ORIGIN : undefined;
	if (binding && !origin) return binding.fetch(request);
	if (!origin) return new Response('SubTrack API is unavailable', { status: 503 });
	// This fallback is only configured in local development/test.
	const base = new URL(origin);
	if (!['localhost', '127.0.0.1'].includes(base.hostname)) {
		throw new Error('Local API transport requires a loopback origin');
	}
	const url = new URL(request.url);
	const headers = new Headers(request.headers);
	headers.set('x-subtrack-local-origin', url.origin);
	for (const name of ['host', 'connection', 'transfer-encoding', 'content-length'])
		headers.delete(name);
	return fetch(new Request(new URL(url.pathname + url.search, base), request), {
		headers,
		redirect: 'manual'
	}).catch((err) => {
		console.error('[local API binding]', err);
		return new Response('Local API is unavailable', { status: 503 });
	});
}

export function forwardPublicApi(event: RequestEvent, canonical: string) {
	const url = new URL(event.url);
	url.pathname = canonical;
	const request = new Request(url, event.request);
	const headers = new Headers(request.headers);
	headers.delete('x-subtrack-web-path');
	headers.delete('x-subtrack-local-origin');
	return sendToApi(event, new Request(request, { headers, redirect: 'manual' }));
}

export function webRpc(event: RequestEvent, action = false) {
	const fetcher: typeof fetch = async (input, init) => {
		const url = new URL(
			typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
		);
		const headers = new Headers(event.request.headers);
		headers.set('x-subtrack-web-path', event.url.pathname + event.url.search);
		headers.delete('x-subtrack-local-origin');
		headers.delete('host');
		headers.delete('content-length');
		if (!action) headers.delete('content-type');
		const request = new Request(
			url,
			action ? new Request(url, event.request) : { method: init?.method ?? 'GET' }
		);
		const response = await sendToApi(event, new Request(request, { headers, redirect: 'manual' }));
		event.locals.apiCookies.push(...response.headers.getSetCookie());
		return response;
	};
	return apiClient(event.url.origin, fetcher)._subtrack;
}

type WireResponse<T> = {
	status: number;
	headers: Headers;
	json(): Promise<
		| { kind: 'data'; data: string & { readonly __result?: T } }
		| { kind: 'failure'; status: number; data: string & { readonly __result?: T } }
		| { kind: 'error'; status: number; message: string }
		| { kind: 'redirect'; status: number; location: string }
	>;
};

const statusCode = (status: number) => (status >= 400 && status <= 599 ? status : 502);

export async function unwrap<T>(response: WireResponse<T>) {
	if (response.status >= 300 && response.status < 400) {
		redirect(response.status, response.headers.get('location') ?? '/');
	}
	if (response.status >= 400) error(statusCode(response.status), 'SubTrack API request failed');
	return readWire(response);
}

export async function loadFromApi<T>(
	response: Promise<WireResponse<T>>
): Promise<Exclude<T, Response>> {
	const result = await unwrap(await response);
	if (result.kind === 'data') return result.data as Exclude<T, Response>;
	if (result.kind === 'redirect') redirect(result.status, result.location);
	error(
		statusCode(result.status),
		result.kind === 'error' ? result.message : 'SubTrack API request failed'
	);
}

type WithoutFailure<T> = T extends { status: number; data: infer D } ? D : T;

export async function actionFromApi<T>(response: Promise<WireResponse<T>>) {
	const result = await unwrap(await response);
	if (result.kind === 'data') return result.data as WithoutFailure<T>;
	if (result.kind === 'failure')
		return fail(result.status, result.data as WithoutFailure<T> & Record<string, unknown>);
	if (result.kind === 'redirect') redirect(result.status, result.location);
	error(statusCode(result.status), result.message);
}
