import { afterEach, expect, it, vi } from 'vitest';
import { POST } from './+server';
import Database from 'better-sqlite3';
import { readFileSync } from 'node:fs';

const session = vi.hoisted(() => vi.fn());
vi.mock('$lib/auth', () => ({ createAuth: () => ({ api: { getSession: session } }) }));
afterEach(() => {
	vi.unstubAllGlobals();
	vi.resetAllMocks();
});

function setup() {
	const db = new Database(':memory:');
	db.exec("CREATE TABLE user (id TEXT PRIMARY KEY); INSERT INTO user VALUES ('owner')");
	db.exec(readFileSync('migrations/0028_subscription_image_quota.sql', 'utf8'));
	session.mockResolvedValue({ user: { id: 'owner' } });
	const contract = {
		serviceName: 'Custom',
		planName: null,
		recurringAmount: null,
		currentCharge: 0,
		currency: null,
		cycle: null,
		firstPayment: null,
		nextBilling: '2027-01-04',
		trialEnd: null,
		previousPayment: null,
		contractStart: null,
		receiptIssued: '2026-12-01'
	};
	const fetchMock = vi.fn(async () =>
		Response.json({
			status: 'completed',
			output: [
				{ content: [{ type: 'output_text', text: JSON.stringify({ contracts: [contract] }) }] }
			]
		})
	);
	vi.stubGlobal('fetch', fetchMock);
	const call = (body = new Uint8Array([255, 216, 255])) =>
		POST({
			request: new Request('https://example.org/api/subscriptions/image-draft', {
				method: 'POST',
				headers: { 'content-type': 'image/jpeg' },
				body
			}),
			locals: {},
			platform: {
				env: {
					OPENAI_API_KEY: 'test',
					DB: {
						prepare: (sql: string) => ({
							bind: (...values: string[]) => ({
								run: () => ({ meta: db.prepare(sql).run(...values) })
							})
						})
					}
				}
			}
		} as unknown as Parameters<typeof POST>[0]);
	return { call, db, fetchMock, contract };
}

it('returns a draft without converting a receipt or next billing date into a first payment', async () => {
	const { call, contract } = setup();
	expect(await (await call()).json()).toEqual({ contracts: [contract] });
});

it('limits upstream attempts per UTC day and renews the allowance', async () => {
	const { call, db, fetchMock } = setup();
	for (let i = 0; i < 3; i++) await call();
	await expect(call()).rejects.toMatchObject({ status: 429 });
	expect(fetchMock).toHaveBeenCalledTimes(3);
	db.exec("UPDATE subscription_image_quota SET day = '2000-01-01'");
	expect((await call()).status).toBe(200);
});

it('rejects invalid images and anonymous requests before contacting OpenAI', async () => {
	const { call, fetchMock } = setup();
	await expect(call(new Uint8Array([1]))).rejects.toMatchObject({ status: 415 });
	session.mockResolvedValue(null);
	await expect(call()).rejects.toMatchObject({ status: 401 });
	expect(fetchMock).not.toHaveBeenCalled();
});
