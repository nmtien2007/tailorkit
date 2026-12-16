import { Accordion, Alert, Badge, Button, Card, Group, SegmentedControl, SimpleGrid, Stack, Table, Text } from '@mantine/core';
import { useEffect, useState } from 'react';
import type { Attempt } from './BenchPage';
import { benchApi, download, type HistoryEntry, type RunReport, type SideSummary, type SplitName } from './benchApi';

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const SIDES = { native: 'Claude native', tailorkit: 'Tailorkit' };
const VERDICT = { pass: 'teal', fail: 'red', inconclusive: 'gray' };

const METRICS: [string, keyof SideSummary, (v: number) => string][] = [
  ['Tokens / question', 'tokens', (v) => Math.round(v).toLocaleString()],
  ['Cost / question', 'cost_usd', (v) => `$${v.toFixed(4)}`],
  ['Time / question', 'latency_ms', (v) => `${(v / 1000).toFixed(1)} s`],
  ['Time, median', 'latency_median_ms', (v) => `${(v / 1000).toFixed(1)} s`],
  ['Time, p90', 'latency_p90_ms', (v) => `${(v / 1000).toFixed(1)} s`],
  ['Time to first token', 'ttft_ms', (v) => `${(v / 1000).toFixed(1)} s`],
];

interface Props { path: string; history: HistoryEntry[]; runId: number | null; onSelect: (id: number) => void;
  currentHash: string | null; onStep: (step: 'Plan' | 'Export') => void; attempt: Attempt }

export function ResultsTab({ path, history, runId, onSelect, currentHash, onStep, attempt }: Props) {
  const [report, setReport] = useState<RunReport | null>(null);
  const [split, setSplit] = useState<SplitName>('test');

  useEffect(() => {
    setReport(null);
    if (runId == null) return;
    attempt(async () => {
      const next = await benchApi.report(path, runId);
      setReport(next);
      setSplit(next.record.kind === 'dry_run' ? 'train' : 'test');
    });
    // history changes when a run finishes, so the shown report is reloaded then
  }, [path, runId, history, attempt]);

  if (!history.length) return <Text c="dimmed">No runs yet.</Text>;

  const shown = history.find((h) => h.id === report?.record.id);
  const changed = !!shown && !!currentHash && shown.toolkitHash !== currentHash;

  return (
    <Stack>
      {changed && (
        <Alert color="yellow" title="The toolkit has changed since this run">
          {shown.toolkit === 'preview'
            ? 'Your current Preview is not what was tested. Run the benchmark again before relying on this result.'
            : 'This run tested the toolkit installed in the project, which is not the same as your current Preview.'}
        </Alert>
      )}
      {report && <Report report={report} split={split} onSplit={setSplit} />}
      <Group justify="space-between">
        <Button variant="default" onClick={() => onStep('Plan')}>Back to Plan</Button>
        <Button onClick={() => onStep('Export')}>Continue to Export</Button>
      </Group>
      <Card withBorder>
        <Text fw={600} mb="xs">History</Text>
        <Table highlightOnHover>
          <Table.Thead>
            <Table.Tr>{['Run', 'Started', 'Kind', 'Tested', 'Status', 'Set', 'Commit', 'Test accuracy', 'Spent'].map((h) => <Table.Th key={h}>{h}</Table.Th>)}</Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {history.map((h) => (
              <Table.Tr key={h.id} tabIndex={0} style={{ cursor: 'pointer' }} bg={h.id === runId ? 'var(--mantine-primary-color-light)' : undefined}
                onClick={() => onSelect(h.id)} onKeyDown={(e) => e.key === 'Enter' && onSelect(h.id)}>
                <Table.Td>#{h.id}</Table.Td>
                <Table.Td>{new Date(h.startedAt).toLocaleString()}</Table.Td>
                <Table.Td>{h.kind}</Table.Td>
                <Table.Td>{h.toolkit}</Table.Td>
                <Table.Td>{h.status}</Table.Td>
                <Table.Td>v{h.setVersion}</Table.Td>
                <Table.Td>{h.commit?.slice(0, 8) ?? '–'}</Table.Td>
                <Table.Td>{h.testAccuracy == null ? '–' : pct(h.testAccuracy)}</Table.Td>
                <Table.Td>${h.spent.toFixed(3)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Card>
    </Stack>
  );
}

function Report({ report: { record, rows, markdown }, split, onSplit }: { report: RunReport; split: SplitName; onSplit: (s: SplitName) => void }) {
  const summary = record.summary;
  if (!summary) return <Alert color="red">Run #{record.id} did not finish ({record.status}).</Alert>;
  const { native, tailorkit, mcnemar } = summary.splits[split];
  const inSplit = rows.filter((r) => split === 'all' || record.splits[r.question_id] === split);
  const wrong = [...new Set(inSplit.filter((r) => !r.correct && !r.error).map((r) => `${r.question_id}|${r.repeat}`))].sort();

  return (
    <Stack>
      <Group justify="space-between">
        <Group>
          <Badge size="lg" color={VERDICT[summary.verdict]}>{summary.verdict}</Badge>
          <Text fw={600}>Run #{record.id}</Text>
          <Text size="sm" c="dimmed">{record.config.model} · {record.config.repeats} repeat(s) · threshold {pct(record.config.threshold)} · ${(record.cost_spent ?? 0).toFixed(3)} spent</Text>
        </Group>
        <Button variant="default" onClick={() => download(`benchmark-run-${record.id}.md`, markdown)}>Export Markdown</Button>
      </Group>
      {record.changed_source_files?.length ? <Alert color="red" title="Source files changed during the run">{record.changed_source_files.join(', ')}</Alert> : null}
      {record.status !== 'done' && <Alert color="yellow">This run stopped early ({record.status}); numbers cover only the finished answers.</Alert>}
      {!record.os_isolation && <Alert color="yellow">bubblewrap was unavailable: only Claude Code permissions isolated the sandbox.</Alert>}
      {summary.warnings.map((w) => <Alert key={w} color="yellow">{w}</Alert>)}
      {record.estimated_full_cost != null && <Alert>Estimated cost of a full run: ${record.estimated_full_cost.toFixed(2)}</Alert>}
      <SegmentedControl w="fit-content" value={split} onChange={(v) => onSplit(v as SplitName)}
        data={[{ value: 'test', label: 'Test' }, { value: 'train', label: 'Train' }, { value: 'all', label: 'All' }]} />
      {!native || !tailorkit ? <Text c="dimmed">No graded answers from both sides on these questions.</Text> : (
        <>
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            {([['native', native], ['tailorkit', tailorkit]] as const).map(([side, s]) => (
              <Card key={side} withBorder>
                <Text size="sm" c="dimmed">{SIDES[side]} accuracy</Text>
                <Text fz={40} fw={700}>{pct(s.accuracy)}</Text>
                <Text size="xs" c="dimmed">± {pct(s.accuracy_sd)} · 95% CI {pct(s.ci_low)} – {pct(s.ci_high)}</Text>
                <Text size="xs" c="dimmed">By repeat: {s.accuracy_by_repeat.map(pct).join(', ')} · errors excluded: {s.errors}</Text>
              </Card>
            ))}
          </SimpleGrid>
          <Table>
            <Table.Thead><Table.Tr><Table.Th>Metric</Table.Th><Table.Th>Claude native</Table.Th><Table.Th>Tailorkit</Table.Th><Table.Th>Difference</Table.Th></Table.Tr></Table.Thead>
            <Table.Tbody>
              {METRICS.map(([label, key, format]) => {
                const a = native[key] as number | null;
                const b = tailorkit[key] as number | null;
                const change = a && b != null ? ((b - a) / a) * 100 : null;
                return (
                  <Table.Tr key={key}>
                    <Table.Td>{label}</Table.Td>
                    <Table.Td>{a == null ? '–' : format(a)}</Table.Td>
                    <Table.Td>{b == null ? '–' : format(b)}</Table.Td>
                    <Table.Td c={change == null || Math.abs(change) < 0.5 ? undefined : change < 0 ? 'teal' : 'red'}>
                      {change == null ? '–' : `${change > 0 ? '+' : ''}${change.toFixed(0)}%`}
                    </Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
          <Text size="sm">
            Accuracy difference {((tailorkit.accuracy - native.accuracy) * 100).toFixed(1)} points. McNemar p = {mcnemar.p_value.toFixed(3)}:{' '}
            {mcnemar.significant ? 'a significant difference.' : 'no significant difference yet.'}
          </Text>
        </>
      )}
      <Text fw={600}>Wrong answers ({wrong.length})</Text>
      <Accordion variant="contained">
        {wrong.map((key) => {
          const [id, repeat] = key.split('|');
          const answers = inSplit.filter((r) => r.question_id === id && r.repeat === Number(repeat)).sort((x, y) => x.side.localeCompare(y.side));
          return (
            <Accordion.Item key={key} value={key}>
              <Accordion.Control>{id} · repeat {repeat} · {record.questions[id].prompt}</Accordion.Control>
              <Accordion.Panel>
                <Stack gap="sm">
                  <Text size="sm"><b>Reference:</b> {record.questions[id].reference || '(keywords)'}</Text>
                  {answers.map((r) => (
                    <div key={r.side}>
                      <Group gap="xs">
                        <Badge color={r.error ? 'gray' : r.correct ? 'teal' : 'red'}>{SIDES[r.side]}: {r.error ? 'error' : r.correct ? 'correct' : 'wrong'}</Badge>
                        <Text size="xs" c="dimmed">{r.error ?? r.judge_reason}</Text>
                      </Group>
                      <pre className="code">{r.answer || '(no answer)'}</pre>
                    </div>
                  ))}
                </Stack>
              </Accordion.Panel>
            </Accordion.Item>
          );
        })}
      </Accordion>
    </Stack>
  );
}
