import { Alert, Badge, Button, Group, Progress, Stack, Tabs, Text } from '@mantine/core';
import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../api';
import type { ScanData, Spec } from '../types';
import type { Toolkit } from '../useToolkit';
import { benchApi, type BenchState, type JobStatus, type Toolkits } from './benchApi';
import { QuestionsTab } from './QuestionsTab';
import { ResultsTab } from './ResultsTab';
import { RunTab } from './RunTab';
import { EmptyState, Heading, Panel } from './shared';
import { GaugeIcon } from '../components/icons';

/** The benchmark works on the wizard's project; this is shown until there is one. */
export function NoProject({ onScanned, onChoose }: { onScanned: (scan: ScanData, spec: Spec) => void; onChoose: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const example = async () => {
    try {
      const res = await api.example();
      onScanned(res.scan, res.spec);
    } catch (err) {
      setError((err as ApiError).message);
    }
  };
  return (
    <Stack gap="md">
      <Heading />
      {error && <Alert color="red">{error}</Alert>}
      <Panel>
        <EmptyState icon={<GaugeIcon size={36} />} title="No project yet" text="The benchmark runs on a scanned project. Choose yours, or try it with an example.">
          <Button onClick={onChoose}>Choose a project</Button>
          <Button variant="default" onClick={example}>Try with an example</Button>
        </EmptyState>
      </Panel>
    </Stack>
  );
}

const count = (n: number) => <Badge variant="default" radius="xl" size="sm">{n}</Badge>;

export function BenchPage({ path, toolkit, onStep }: { path: string; toolkit: Toolkit; onStep: (step: 'Plan' | 'Export') => void }) {
  const [state, setState] = useState<BenchState | null>(null);
  const [job, setJob] = useState<JobStatus | null>(null);
  const [tab, setTab] = useState<string | null>(null);
  const [runId, setRunId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** Runs a server call and shows its error on the page. Resolves to false when it failed. */
  const attempt = useCallback(async (work: () => Promise<void>) => {
    setError(null);
    try {
      await work();
      return true;
    } catch (err) {
      setError((err as ApiError).message);
      return false;
    }
  }, []);

  // what can be tested now; dropped as soon as the Preview changes, so it never describes an older one
  const spec = toolkit.spec;
  const [found, setFound] = useState<{ spec: Spec | null; toolkits: Toolkits } | null>(null);
  useEffect(() => {
    let stale = false;
    attempt(async () => {
      const toolkits = await benchApi.toolkits(path, spec);
      if (!stale) setFound({ spec, toolkits });
    });
    return () => { stale = true; };
  }, [path, spec, attempt]);
  const toolkits = found && found.spec === spec && !toolkit.loading ? found.toolkits : null;

  useEffect(() => {
    attempt(async () => {
      const next = await benchApi.state(path);
      setState(next);
      setTab(next.set.questions.length ? 'run' : 'questions');
    });
    benchApi.status().then(setJob).catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once, on mount
  }, []);

  // poll while a run is going; when it ends, refresh history and show the result
  useEffect(() => {
    if (!job?.running) return;
    const timer = setInterval(async () => {
      const next = await benchApi.status().catch(() => null);
      if (!next) return;
      setJob(next);
      if (next.running || !path) return;
      attempt(async () => setState(await benchApi.state(path)));
      if (next.runId && !next.error) {
        setRunId(next.runId);
        setTab('results');
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [job?.running, path, attempt]);

  return (
    <Stack gap="md">
      <Heading path={path} />
      {error && <Alert color="red" withCloseButton onClose={() => setError(null)}>{error}</Alert>}
      {job?.error && <Alert color="red" title="The last run failed">{job.error}</Alert>}
      {job?.running && (
        <Alert title={`Running: ${job.done} of ${job.total} answers, $${job.spent.toFixed(3)} spent`}>
          <Stack gap="xs">
            <Progress value={(job.done / job.total) * 100} animated />
            <Group justify="space-between">
              <Text size="xs">{job.project}</Text>
              <Button size="xs" color="red" variant="light" disabled={job.stopping} onClick={() => attempt(async () => setJob(await benchApi.stop()))}>
                {job.stopping ? 'Stopping after the current answers…' : 'Stop'}
              </Button>
            </Group>
          </Stack>
        </Alert>
      )}
      {state && (
        <Tabs value={tab} onChange={setTab} keepMounted className="bm-tabs">
          <Tabs.List mb="lg">
            <Tabs.Tab value="questions" rightSection={count(state.set.questions.length)}>Questions</Tabs.Tab>
            <Tabs.Tab value="run">Run</Tabs.Tab>
            <Tabs.Tab value="results" rightSection={count(state.history.length)}>Results</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value="questions">
            <QuestionsTab path={path} state={state} onState={setState} attempt={attempt} />
          </Tabs.Panel>
          <Tabs.Panel value="run">
            <RunTab path={path} toolkit={toolkit} found={toolkits} state={state} running={!!job?.running} onJob={setJob} attempt={attempt} />
          </Tabs.Panel>
          <Tabs.Panel value="results">
            <ResultsTab path={path} history={state.history} runId={runId ?? state.history[0]?.id ?? null} onSelect={setRunId}
              currentHash={toolkits?.preview.hash ?? null} onStep={onStep} onRun={() => setTab('run')} attempt={attempt} />
          </Tabs.Panel>
        </Tabs>
      )}
    </Stack>
  );
}

export type Attempt = (work: () => Promise<void>) => Promise<boolean>;
