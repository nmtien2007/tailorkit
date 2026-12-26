import { Accordion, Alert, Badge, Button, Group, Paper, SegmentedControl, SimpleGrid, Stack, Table, Text, Title, Tooltip } from '@mantine/core';
import { useEffect, useState, type ReactNode } from 'react';
import type { Attempt } from './BenchPage';
import { benchApi, download, type HistoryEntry, type RunReport, type SideSummary, type SplitName } from './benchApi';
import { EmptyState, Panel } from './shared';
import { ArrowLeftIcon, ArrowRightIcon, BulbIcon, ChartIcon, CheckIcon, DownloadIcon, InfoIcon, WarningIcon } from '../components/icons';

const pct = (v: number) => `${(v * 100).toFixed(1)}%`;
const SIDES = { native: 'Claude native', tailorkit: 'Tailorkit' };
const VERDICT = {
  pass: { color: 'teal', icon: <CheckIcon size={13} />, help: 'Tailorkit accuracy on the test questions reaches the threshold.' },
  fail: { color: 'red', icon: <WarningIcon size={13} />, help: 'Tailorkit accuracy on the test questions is below the threshold.' },
  inconclusive: { color: 'yellow', icon: <WarningIcon size={13} />, help: 'No verdict: the run is not complete (a dry run never is) or has no graded test answers.' },
};

const seconds = (v: number) => `${(v / 1000).toFixed(1)} s`;
type Metric = [label: string, key: keyof SideSummary, format: (v: number) => string];
const HEADLINE: Metric[] = [
  ['Tokens / question', 'tokens', (v) => Math.round(v).toLocaleString()],
  ['Cost / question', 'cost_usd', (v) => `$${v.toFixed(4)}`],
  ['Time / question', 'latency_ms', seconds],
];
const LATENCY: Metric[] = [
  ['Median', 'latency_median_ms', seconds],
  ['90th percentile', 'latency_p90_ms', seconds],
  ['Time to first token', 'ttft_ms', seconds],
];
const started = (at: string) => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const STATUS: Record<string, string> = { done: 'Done', running: 'Running', failed: 'Failed', stopped_cost: 'Stopped at cost cap', stopped_user: 'Stopped by you' };
const status = (s: string) => STATUS[s] ?? s;
const KIND = (kind: string) => (kind === 'dry_run' ? 'Dry run' : 'Full run');
const COLUMNS = ['Run', 'Started', 'Kind', 'Tested', 'Status', 'Set', 'Commit', 'Test accuracy', 'Spent'];
const NUMERIC = ['Test accuracy', 'Spent'];

interface Props { path: string; history: HistoryEntry[]; runId: number | null; onSelect: (id: number) => void;
  currentHash: string | null; onStep: (step: 'Plan' | 'Export') => void; onRun: () => void; attempt: Attempt }

export function ResultsTab({ path, history, runId, onSelect, currentHash, onStep, onRun, attempt }: Props) {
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

  if (!history.length) {
    return (
      <Panel>
        <EmptyState icon={<ChartIcon size={36} />} title="No runs yet" text="Start a run to see how Claude native and your Tailorkit compare.">
          <Button onClick={onRun}>Go to Run</Button>
        </EmptyState>
      </Panel>
    );
  }

  const shown = history.find((h) => h.id === report?.record.id);
  const changed = !!shown && !!currentHash && shown.toolkitHash !== currentHash;

  return (
    <Stack>
      {changed && (
        <Alert color="yellow" icon={<WarningIcon size={18} />} className="bm-stale">
          <Group justify="space-between" gap="xs">
            <Text size="sm">
              <b>The toolkit has changed since this run.</b>{' '}
              {shown.toolkit === 'preview'
                ? 'Your current Preview is not what was tested.'
                : 'This run tested the installed toolkit, not your current Preview.'}
            </Text>
            <Button size="xs" variant="default" onClick={onRun}>Run again</Button>
          </Group>
        </Alert>
      )}
      {report && (
        <Panel>
          <Report report={report} split={split} onSplit={setSplit} onRun={onRun} />
        </Panel>
      )}
      <Panel>
        <Group justify="space-between" className="bm-section">
          <Title order={5}>Run history</Title>
          <Text size="xs" c="dimmed">Select a run to see its report</Text>
        </Group>
        <Table.ScrollContainer minWidth={820}>
          <Table highlightOnHover verticalSpacing="sm" horizontalSpacing="md" className="bm-table bm-history">
            <Table.Thead>
              <Table.Tr>{COLUMNS.map((h) => <Table.Th key={h} ta={NUMERIC.includes(h) ? 'right' : undefined}>{h}</Table.Th>)}</Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {history.map((h) => (
                <Table.Tr key={h.id} tabIndex={0} aria-selected={h.id === runId}
                  onClick={() => onSelect(h.id)} onKeyDown={(e) => e.key === 'Enter' && onSelect(h.id)}>
                  <Table.Td fw={600}>#{h.id}</Table.Td>
                  <Table.Td>{started(h.startedAt)}</Table.Td>
                  <Table.Td>{KIND(h.kind)}</Table.Td>
                  <Table.Td tt="capitalize">{h.toolkit}</Table.Td>
                  <Table.Td>
                    <Badge variant="light" radius="xl" tt="none" color={h.status === 'done' ? 'teal' : h.status === 'failed' ? 'red' : 'yellow'} leftSection={<span className="bm-dot" />}>{status(h.status)}</Badge>
                  </Table.Td>
                  <Table.Td>v{h.setVersion}</Table.Td>
                  <Table.Td ff="monospace">{h.commit?.slice(0, 8) ?? '—'}</Table.Td>
                  <Table.Td ta="right">{h.testAccuracy == null ? '—' : pct(h.testAccuracy)}</Table.Td>
                  <Table.Td ta="right">${h.spent.toFixed(3)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Panel>
      <Group justify="space-between">
        <Button variant="default" leftSection={<ArrowLeftIcon />} onClick={() => onStep('Plan')}>Back to Plan</Button>
        <Button rightSection={<ArrowRightIcon />} onClick={() => onStep('Export')}>Continue to Export</Button>
      </Group>
    </Stack>
  );
}

/** Tailorkit against native. For tokens, cost and time, lower is better. */
function Change({ a, b }: { a: number | null; b: number | null }) {
  if (!a || b == null) return <Text span size="sm" c="dimmed">—</Text>;
  const change = ((b - a) / a) * 100;
  return (
    <Badge variant="light" radius="xl" color={Math.abs(change) < 0.5 ? 'gray' : change < 0 ? 'teal' : 'red'}>
      {`${change > 0 ? '+' : ''}${change.toFixed(0)}%`}
    </Badge>
  );
}

function Tile({ label, value, change, note }: { label: string; value: string; change: ReactNode; note: string }) {
  return (
    <Paper withBorder radius="md" p="md" className="bm-tile">
      <Text size="xs" c="dimmed">{label}</Text>
      <Group justify="space-between" wrap="nowrap" my={4}>
        <Text fz={26} fw={650} lh={1.2}>{value}</Text>
        {change}
      </Group>
      <Text size="xs" c="dimmed">{note}</Text>
    </Paper>
  );
}

/** One bar per side on a shared 0–100% scale, with its 95% interval and the pass threshold. */
function AccuracyChart({ native, tailorkit, threshold }: { native: SideSummary; tailorkit: SideSummary; threshold: number }) {
  const at = (v: number) => `${v * 100}%`;
  return (
    <div className="bm-chart">
      {([['native', native], ['tailorkit', tailorkit]] as const).map(([side, s]) => (
        <Tooltip.Floating key={side} label={`± ${pct(s.accuracy_sd)} · by repeat: ${s.accuracy_by_repeat.map(pct).join(', ')}`}>
          <div className="bm-bar-row">
            <div>
              <Text size="sm" fw={500}>{SIDES[side]}</Text>
              <Text size="xs" c="dimmed">{s.errors} errors excluded</Text>
            </div>
            <div className="bm-track">
              <i className={`bm-bar ${side}`} style={{ width: at(s.accuracy) }} />
              <i className="bm-ci" style={{ left: at(s.ci_low), width: at(s.ci_high - s.ci_low) }} />
              <i className="bm-threshold" style={{ left: at(threshold) }} />
            </div>
            <div>
              <Text size="lg" fw={650} ta="right">{pct(s.accuracy)}</Text>
              <Text size="xs" c="dimmed" ta="right">CI {pct(s.ci_low)} – {pct(s.ci_high)}</Text>
            </div>
          </div>
        </Tooltip.Floating>
      ))}
      <Group gap="lg" mt="xs" className="bm-legend">
        <span><i className="bm-key-ci" />95% confidence interval</span>
        <span><i className="bm-key-threshold" />Pass threshold {pct(threshold)}</span>
      </Group>
    </div>
  );
}

function Report({ report: { record, rows, markdown }, split, onSplit, onRun }: { report: RunReport; split: SplitName; onSplit: (s: SplitName) => void; onRun: () => void }) {
  const summary = record.summary;
  if (!summary) return <Alert color="red" m="lg">Run #{record.id} did not finish ({status(record.status)}).</Alert>;
  const { native, tailorkit, mcnemar } = summary.splits[split];
  const inSplit = rows.filter((r) => split === 'all' || record.splits[r.question_id] === split);
  const asked = new Set(inSplit.map((q) => q.question_id)).size;
  const points = native && tailorkit ? (tailorkit.accuracy - native.accuracy) * 100 : 0;
  const notes = [
    ...(record.status !== 'done' ? [`${status(record.status)}: the numbers cover only the finished answers.`] : []),
    ...(!record.os_isolation ? ['bubblewrap was unavailable: only Claude Code permissions isolated the sandbox.'] : []),
    ...summary.warnings,
  ];
  const wrong = [...new Set(inSplit.filter((r) => !r.correct && !r.error).map((r) => `${r.question_id}|${r.repeat}`))].sort();

  return (
    <>
      <Group justify="space-between" align="flex-start" className="bm-section bm-rule">
        <Stack gap={6}>
          <Group gap="sm">
            <Title order={4}>Run #{record.id}</Title>
            <Tooltip label={VERDICT[summary.verdict].help} multiline w={280} events={{ hover: true, focus: true, touch: true }}>
              <Badge size="lg" radius="xl" variant="light" color={VERDICT[summary.verdict].color} className="bm-verdict" tabIndex={0}
                leftSection={VERDICT[summary.verdict].icon} rightSection={<InfoIcon size={13} />}>
                {summary.verdict}
              </Badge>
            </Tooltip>
          </Group>
          <Text size="sm" c="dimmed">
            {KIND(record.kind)} · {record.config.model} · {record.config.repeats} repeat(s) · threshold {pct(record.config.threshold)} · ${(record.cost_spent ?? 0).toFixed(3)} spent
          </Text>
        </Stack>
        <Button size="xs" variant="default" leftSection={<DownloadIcon />} onClick={() => download(`benchmark-run-${record.id}.md`, markdown)}>Export Markdown</Button>
      </Group>

      {record.estimated_full_cost != null && (
        <Group justify="space-between" className="bm-strip bm-rule">
          <Group gap="xs">
            <BulbIcon />
            <Text size="sm">This was a dry run. A full run is estimated at <b>${record.estimated_full_cost.toFixed(2)}</b>.</Text>
          </Group>
          <Button size="compact-sm" variant="subtle" rightSection={<ArrowRightIcon />} onClick={onRun}>Set up full run</Button>
        </Group>
      )}

      <Stack className="bm-section bm-rule">
        {!!record.changed_source_files?.length && <Alert color="red" title="Source files changed during the run">{record.changed_source_files.join(', ')}</Alert>}
        {notes.length > 0 && (
          <Alert color="yellow" icon={<WarningIcon size={18} />} className="bm-stale">
            {notes.map((n) => <Text key={n} size="sm">{n}</Text>)}
          </Alert>
        )}
        <Group justify="space-between">
          <SegmentedControl size="xs" color="brand" withItemsBorders={false} value={split} onChange={(v) => onSplit(v as SplitName)}
            data={[{ value: 'test', label: 'Test' }, { value: 'train', label: 'Train' }, { value: 'all', label: 'All' }]} />
          <Text size="xs" c="dimmed">{asked} question(s) in this view</Text>
        </Group>
        {!native || !tailorkit ? <Text c="dimmed" ta="center" py="xl">No graded answers from both sides on these questions.</Text> : (
          <>
            <SimpleGrid cols={{ base: 1, xs: 2, md: 4 }} spacing="sm">
              <Tile label="Tailorkit accuracy" value={pct(tailorkit.accuracy)} note={`Claude native ${pct(native.accuracy)}`}
                change={<Badge variant="light" radius="xl" tt="none" color={Math.abs(points) < 0.05 ? 'gray' : points > 0 ? 'teal' : 'red'}>{`${points > 0 ? '+' : ''}${points.toFixed(1)} pts`}</Badge>} />
              {HEADLINE.map(([label, key, format]) => {
                const a = native[key] as number | null;
                const b = tailorkit[key] as number | null;
                return <Tile key={key} label={label} value={b == null ? '—' : format(b)} note={`Claude native ${a == null ? '—' : format(a)}`} change={<Change a={a} b={b} />} />;
              })}
            </SimpleGrid>

            <Title order={5} mt="sm">Accuracy</Title>
            <AccuracyChart native={native} tailorkit={tailorkit} threshold={record.config.threshold} />
            <Text size="sm" c="dimmed">
              McNemar p = {mcnemar.p_value.toFixed(3)}: {mcnemar.significant ? 'the difference is significant.' : 'no significant difference yet.'}
            </Text>

            <Title order={5} mt="sm">Latency</Title>
            <Table verticalSpacing="xs" horizontalSpacing="sm" className="bm-table">
              <Table.Thead>
                <Table.Tr><Table.Th>Metric</Table.Th><Table.Th ta="right">Claude native</Table.Th><Table.Th ta="right">Tailorkit</Table.Th><Table.Th ta="right">Difference</Table.Th></Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {LATENCY.map(([label, key, format]) => {
                  const a = native[key] as number | null;
                  const b = tailorkit[key] as number | null;
                  return (
                    <Table.Tr key={key}>
                      <Table.Td>{label}</Table.Td>
                      <Table.Td ta="right">{a == null ? '—' : format(a)}</Table.Td>
                      <Table.Td ta="right">{b == null ? '—' : format(b)}</Table.Td>
                      <Table.Td ta="right"><Change a={a} b={b} /></Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </>
        )}
      </Stack>

      <Stack className="bm-section" gap="sm">
        <Group gap="xs">
          <Title order={5}>Wrong answers</Title>
          <Badge variant="light" radius="xl" color={wrong.length ? 'red' : 'teal'}>{wrong.length}</Badge>
        </Group>
        {!wrong.length && <Text size="sm" c="dimmed">No graded answer in this view was wrong.</Text>}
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
    </>
  );
}
