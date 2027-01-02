// Test-only bridge: the browser approves, then the simulated MCP client registers.
// The first results read must still show the genuine approved/unconfirmed state.
export function exploreRegistration({ readApproval, create, verify }) {
	let state = 'awaiting_approval';
	let pending;
	let readsAfterRegistration = 0;
	let reason = null;
	return {
		approved(status) {
			if (status === 204 && state === 'awaiting_approval') state = 'awaiting_results';
		},
		async beforeResultsRead() {
			await pending;
			return state;
		},
		afterResultsRead(status, readState) {
			if (status !== 200) return;
			if (readState === 'registered' && state === 'registered') {
				readsAfterRegistration++;
				return;
			}
			if (readState !== 'awaiting_results' || state !== 'awaiting_results') return;
			state = 'registering';
			// Install the shared promise synchronously; repeated reads cannot start
			// a second MCP invocation. Only Node has the credentials and batch ID.
			pending = (async () => {
				try {
					const review = await readApproval();
					const ids = review.approvedIds;
					const expected = ['TestFlix', 'TestMusic', 'TestCloud', 'TestAI'];
					if (
						review.staging !== true ||
						review.account !== 'tester@example.test' ||
						!Array.isArray(ids) ||
						ids.length !== 4 ||
						review.candidates?.length !== 4 ||
						!expected.every(
							(name, i) =>
								ids.includes(i + 1) &&
								review.candidates.some((item) => item.id === i + 1 && item.serviceName === name)
						) ||
						review.candidates.find((item) => item.id === 4)?.amount !== 3000
					) {
						state = 'blocked';
						reason = 'unexpected_approval';
						return;
					}
					// An actual committed approval, but not a registration yet.
					if (
						review.results?.length !== 4 ||
						!ids.every((id) =>
							review.results.some((row) => row.id === id && row.status === 'unconfirmed')
						)
					)
						throw new Error('Unexpected pre-registration result');
					const result = await create();
					if (
						result?.status !== 'finished' ||
						result.results?.length !== 4 ||
						!result.results.every((row) => row.status === 'created' && row.subscriptionId) ||
						new Set(result.results.map((row) => row.subscriptionId)).size !== 4 ||
						!ids.every((id) => result.results.some((row) => row.candidateId === id))
					)
						throw new Error('Registration did not create four distinct contracts');
					await verify(result, review);
					state = 'registered';
				} catch {
					// Never include worker/provider exceptions or credentials in this diagnostic.
					state = 'error';
					reason = 'registration_verification_failed';
				}
			})();
		},
		async report() {
			await pending;
			return { state, readsAfterRegistration, reason };
		}
	};
}
