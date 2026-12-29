import test from 'node:test';
import assert from 'node:assert/strict';
import { summarize } from './mcp-explore-summary.mjs';

const success = { EXPLORE_OUTCOME: 'success' };
const registered = { state: 'registered', readsAfterRegistration: 1 };
function report(overrides = {}) {
  return {
    run: {
      explore: {
        ended: 'finished',
        steps: [{ title: '全選択', status: 'passed' }],
        findings: [],
        ...overrides
      }
    }
  };
}

test('missing secret takes precedence over scheduled success and manual failure', () => {
  for (const outcome of ['success', 'failure']) {
    assert.match(
      summarize({ EXPLORE_OUTCOME: outcome, MISSING_KEY: 'true' }),
      /未実施.*MCP_EXPLORE_OPENAI_API_KEY/
    );
  }
});

test('skipped, missing and incomplete reports never claim completion', () => {
  assert.match(summarize({ EXPLORE_OUTCOME: 'skipped' }), /未完了/);
  for (const data of [null, {}, { run: { explore: {} } }]) {
    assert.match(summarize(success, data), /結果を確認できません/);
  }
  for (const fields of [
    { steps: [] },
    { ended: 'time' },
    { ended: 'step-limit' },
    { steps: [{ status: 'blocked' }] }
  ]) {
    assert.match(summarize(success, report(fields)), /要確認/);
  }
});

test('renders observed steps and distinguishes warnings from failures', () => {
  const text = summarize(
    success,
    report({ findings: [{ kind: 'warning', title: '小さいボタン', severity: 2 }] }), registered
  );
  assert.match(text, /\*\*完了\*\*/);
  assert.match(text, /操作成功 1\/1件、問題候補 0件、警告 1件/);
  assert.match(text, /【成功】全選択/);
  assert.match(text, /再現手順の記録なし/);
});

test('failed runs retain findings and untrusted output cannot close the code block', () => {
  const text = summarize(
    { EXPLORE_OUTCOME: 'failure' },
    report({
      summary: '総括\n```\n![link](https://example.com)',
      steps: [{ status: 'failed', title: '入力', summary: '失敗の詳細' }],
      findings: [
        {
          kind: 'issue',
          severity: 4,
          title: '編集が消える',
          expected: '保持',
          actual: '初期化',
          reproduction: ['入力する', '再選択する']
        }
      ]
    })
  );
  assert.match(text, /要確認/);
  assert.match(text, /問題候補 1件/);
  assert.match(text, /期待した動作　保持\n実際の動作　初期化/);
  assert.match(text, /1\. 入力する\n2\. 再選択する/);
  assert.match(text, /失敗の詳細/);
  assert.doesNotMatch(text, /\n```\n!\[/);
});

test('provider rejection is distinct from a clean report and keeps raw errors private', () => {
  const data = report({ steps: [], ended: 'aborted' });
  data.run.results = [
    {
      attempts: [
        { error: { code: 'MODEL_PROVIDER_FAILED', message: 'deprecated sensitive-value' } }
      ]
    }
  ];
  const text = summarize({ EXPLORE_OUTCOME: 'failure' }, data);
  assert.match(text, /モデルが廃止/);
  assert.match(text, /判定できません/);
  assert.doesNotMatch(text, /sensitive-value|指摘はありません/);
});

test('distinguishes findings, blocked steps, incomplete coverage and infrastructure errors', () => {
  assert.match(summarize(success, report(), registered), /\*\*PASS\*\*/);
  assert.match(summarize(success, report({ findings: [{ kind: 'issue' }] }), registered), /\*\*FINDING\*\*/);
  assert.match(summarize(success, report({ steps: [{ status: 'blocked' }] }), registered), /\*\*BLOCKED\*\*/);
  assert.match(summarize(success, report(), { state: 'blocked' }), /\*\*BLOCKED\*\*/);
  for (const r of [{ state: 'awaiting_approval' }, { state: 'awaiting_results' }, { state: 'registered', readsAfterRegistration: 0 }]) {
    assert.match(summarize(success, report(), r), /\*\*INCONCLUSIVE\*\*/);
  }
  assert.match(summarize(success, report(), { state: 'error' }), /\*\*ERROR\*\*/);
  assert.match(summarize(success, report()), /\*\*ERROR\*\*/);
});
