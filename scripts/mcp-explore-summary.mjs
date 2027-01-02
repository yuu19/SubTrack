import { readFile } from 'node:fs/promises';

const endings = {
  finished: '探索終了',
  skipped: 'スキップ',
  'step-limit': 'ステップ上限',
  time: '時間切れ',
  stuck: '操作失敗が連続',
  aborted: '中断'
};
const statuses = { passed: '成功', failed: '失敗', blocked: '操作不可', exhausted: '上限到達' };

// Keep model output inside a plain text block, including pasted Markdown and HTML.
function line(value) {
  return String(value ?? '')
    .replace(/\s+/gu, ' ')
    .replaceAll('`', '｀')
    .slice(0, 1500);
}

export function summarize({ EXPLORE_OUTCOME: outcome, MISSING_KEY: missing }, report, registration) {
  const heading = '## MCP承認画面のAI探索（Chromium・架空データ）\n\n';
  if (missing === 'true') {
    return heading + '**未実施** — `MCP_EXPLORE_OPENAI_API_KEY` が未設定のためスキップしました。';
  }
  if (outcome === 'skipped' || outcome === 'cancelled') {
    return heading + '**未完了** — 前のステップの失敗や実行のキャンセルを確認してください。';
  }
  const data = report?.run?.explore;
  if (!Array.isArray(data?.steps) || !Array.isArray(data.findings)) {
    return (
      heading +
      '**ERROR · 結果を確認できません** — 探索レポートがないか、形式が不正です。探索ログを確認してください。'
    );
  }
  const { steps, findings, ended, summary } = data;
  const providerError = report.run.results
    ?.flatMap((result) => result.attempts ?? [])
    .find((attempt) => attempt.error?.code === 'MODEL_PROVIDER_FAILED')?.error;
  const passed = steps.filter((step) => step.status === 'passed').length;
  const issues = findings.filter((item) => item.kind === 'issue').length;
  const registered = registration?.state === 'registered' && Number.isInteger(registration.readsAfterRegistration) && registration.readsAfterRegistration > 0;
  const bridgeStates = new Set(['awaiting_approval', 'awaiting_results', 'registered', 'blocked', 'error']);
  const complete =
    outcome === 'success' && ended === 'finished' && passed > 0 &&
    passed === steps.length && !issues && registered && !providerError;
  const verdict = providerError || !bridgeStates.has(registration?.state) || registration.state === 'error'
    ? 'ERROR'
    : issues ? 'FINDING'
    : registration.state === 'blocked' || steps.some((step) => step.status === 'blocked') ? 'BLOCKED'
    : complete ? 'PASS'
    : ended === 'finished' && passed > 0 && passed === steps.length && registered && outcome === 'failure'
      ? 'ERROR' : 'INCONCLUSIVE';
  const lines = [
    heading + '**' + (complete ? '完了' : '要確認') + '** — **' + verdict + '** · ' + (endings[ended] ?? '終了理由不明'),
    '契約登録の検証: ' + (registered ? '4件の登録・再試行・結果画面の取得を確認' : registration?.state === 'registered' ? '登録は確認済み、結果画面は未取得' : registration?.state === 'blocked' ? '承認対象または内容が探索目標と不一致' : registration?.state === 'error' ? '登録またはDB照合に失敗' : '未確認'),
    '操作成功 ' +
      passed +
      '/' +
      steps.length +
      '件、問題候補 ' +
      issues +
      '件、警告 ' +
      (findings.length - issues) +
      '件',
    '詳細は成果物 `mcp-chromium-*` の `exploration/report.json` と操作記録を確認してください。'
  ];
  if (providerError) {
    // Do not publish raw provider errors. They can contain credentials.
    lines.push(
      /deprecated/i.test(providerError.message)
        ? '指定モデルが廃止されました。MCP_EXPLORE_MODEL を更新してください。'
        : 'モデルの呼び出しに失敗しました。探索ログを確認してください。'
    );
  }
  if (!steps.length && !findings.length) {
    lines.push('AIの操作記録がないため、画面の問題は判定できません。');
    return lines.join('\n\n');
  }
  lines.push('### AIの所見と再現手順');
  const block = (rows) => '```text\n' + rows.join('\n') + '\n```';
  if (summary) lines.push(block([line(summary)]));
  if (!findings.length) lines.push('報告された指摘はありません。未確認の操作は判定対象外です。');
  for (const item of findings) {
    const actions = Array.isArray(item.reproduction) ? item.reproduction : [];
    lines.push(
      block([
        (item.kind === 'issue' ? '問題候補' : '警告') +
          '（重要度 ' +
          line(item.severity) +
          '/5） ' +
          line(item.title),
        '期待した動作　' + line(item.expected),
        '実際の動作　' + line(item.actual),
        actions.length ? '再現手順' : '再現手順の記録なし',
        ...actions.map((action, i) => i + 1 + '. ' + line(action))
      ])
    );
  }
  lines.push('### 操作記録');
  for (const step of steps) {
    lines.push(
      block([
        '【' + (statuses[step.status] ?? '不明') + '】' + line(step.title),
        line(step.summary ?? step.errorCode)
      ])
    );
  }
  return lines.join('\n\n');
}

if (import.meta.main) {
  const report = await readFile('apps/web/test-results/mcp/exploration/report.json', 'utf8')
    .then(JSON.parse)
    .catch(() => null);
  const result = await readFile('apps/web/test-results/mcp/explore.json', 'utf8')
    .then(JSON.parse)
    .catch(() => null);
  console.log(summarize(process.env, report, result?.registration));
}
