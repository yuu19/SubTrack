import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exploreRegistration } from './mcp-explore-registration.mjs';

const ids = [1, 2, 3, 4];
const candidates = ['TestFlix', 'TestMusic', 'TestCloud', 'TestAI'].map((serviceName, index) => ({
	id: index + 1,
	serviceName,
	amount: index === 3 ? 3000 : 1000 + index
}));
const approved = {
	staging: true,
	account: 'tester@example.test',
	approvedIds: ids,
	candidates,
	results: ids.map((id) => ({ id, status: 'unconfirmed' }))
};
const created = {
	status: 'finished',
	results: ids.map((candidateId) => ({
		candidateId,
		status: 'created',
		subscriptionId: 'id-' + candidateId
	}))
};
function fixture(overrides = {}) {
	let calls = 0;
	const bridge = exploreRegistration({
		readApproval: async () => approved,
		create: async () => {
			calls++;
			return created;
		},
		verify: async () => {},
		...overrides
	});
	return { bridge, calls: () => calls };
}

test('reads and unsuccessful approvals never trigger registration', async () => {
	const { bridge, calls } = fixture();
	for (const status of [400, 409, 422, 500, 204]) {
		if (status === 204) break;
		bridge.approved(status);
		bridge.afterResultsRead(200, await bridge.beforeResultsRead());
	}
	assert.equal(calls(), 0);
	assert.equal((await bridge.report()).state, 'awaiting_approval');
	bridge.approved(204);
	bridge.afterResultsRead(503, await bridge.beforeResultsRead());
	assert.equal(calls(), 0);
	assert.equal((await bridge.report()).state, 'awaiting_results');
});

test('first approved read triggers exactly one invocation, later reads wait for verification', async () => {
	const { promise, resolve } = Promise.withResolvers();
	let calls = 0;
	const { bridge } = fixture({
		create: async () => {
			calls++;
			return promise;
		}
	});
	bridge.approved(204);
	const initialRead = await bridge.beforeResultsRead();
	bridge.afterResultsRead(200, initialRead);
	bridge.approved(204);
	bridge.afterResultsRead(200, initialRead);
	let complete = false;
	const waiting = bridge.beforeResultsRead().then(() => {
		complete = true;
	});
	await Promise.resolve();
	assert.equal(calls, 1);
	assert.equal(complete, false);
	resolve(created);
	await waiting;
	// A response fetched before registration must not count as registered results.
	bridge.afterResultsRead(200, initialRead);
	assert.equal((await bridge.report()).readsAfterRegistration, 0);
	bridge.afterResultsRead(200, await bridge.beforeResultsRead());
	assert.deepEqual(await bridge.report(), {
		state: 'registered',
		readsAfterRegistration: 1,
		reason: null
	});
	assert.equal(calls, 1);
});

test('wrong selection, identity or edited price never triggers MCP write', async () => {
	for (const review of [
		{ ...approved, approvedIds: [1, 2, 3, 5] },
		{ ...approved, account: 'other@example.test' },
		{ ...approved, staging: false },
		{
			...approved,
			candidates: candidates.map((item) => (item.id === 4 ? { ...item, amount: 2000 } : item))
		}
	]) {
		const { bridge, calls } = fixture({ readApproval: async () => review });
		bridge.approved(204);
		bridge.afterResultsRead(200, await bridge.beforeResultsRead());
		assert.deepEqual(await bridge.report(), {
			state: 'blocked',
			readsAfterRegistration: 0,
			reason: 'unexpected_approval'
		});
		assert.equal(calls(), 0);
	}
});

test('partial or failing MCP registration is never reported as registered or retried implicitly', async () => {
	for (const create of [
		async () => ({ ...created, results: created.results.slice(0, 3) }),
		async () => {
			throw new Error('private details');
		}
	]) {
		let calls = 0;
		const { bridge } = fixture({
			create: async () => {
				calls++;
				return create();
			}
		});
		bridge.approved(204);
		bridge.afterResultsRead(200, await bridge.beforeResultsRead());
		assert.deepEqual(await bridge.report(), {
			state: 'error',
			readsAfterRegistration: 0,
			reason: 'registration_verification_failed'
		});
		bridge.afterResultsRead(200, await bridge.beforeResultsRead());
		assert.equal(calls, 1);
	}
});
