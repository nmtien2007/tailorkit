import { Badge, Card, Text, Title } from '@mantine/core';
import { useState } from 'react';
import { ArrowRightIcon, CheckIcon, WarningIcon } from '../components/icons';
import type { Dashboard, RecentRun } from '../types';
import { ago, percent } from './format';

const SHOWN = 3;
const VERDICT = {
  pass: { color: 'teal', icon: <CheckIcon size={11} /> },
  fail: { color: 'red', icon: <WarningIcon size={11} /> },
  inconclusive: { color: 'yellow', icon: <WarningIcon size={11} /> },
};

export function RecentRuns({ runs, go }: { runs: RecentRun[]; go: (hash: string) => void }) {
  const [all, setAll] = useState(false);
  return (
    <Card withBorder className="home-panel">
      <Title order={4}>Recent Benchmark Runs</Title>
      <Text size="sm" c="dimmed">Across all project versions</Text>
      {runs.length === 0 && <Text size="sm" c="dimmed" mt="md">No benchmark has been run yet. Open a workspace and choose Benchmark.</Text>}
      <div className="home-runs">
        {(all ? runs : runs.slice(0, SHOWN)).map((r) => {
          const verdict = r.verdict && VERDICT[r.verdict];
          return (
            <button key={`${r.projectId}-${r.id}`} type="button" className="home-run" onClick={() => go(`#/p/${r.projectId}/bench`)}>
              <span>
                <b>{r.project} • {r.version ? `v${r.version}` : `run #${r.id}`}</b>
                <small>{r.dryRun ? 'dry run' : `${r.repeats} ${r.repeats === 1 ? 'repeat' : 'repeats'}`} • {r.model}</small>
              </span>
              <span className="home-run-result">
                <Badge variant="light" radius="xl" color={verdict ? verdict.color : 'gray'} leftSection={verdict && verdict.icon}>
                  {r.verdict ?? r.status.replace('_', ' ')}
                </Badge>
                {r.saving !== null && <small>{percent(r.saving)} tokens</small>}
                <small>{ago(r.startedAt)}</small>
              </span>
            </button>
          );
        })}
      </div>
      {runs.length > SHOWN && (
        <button type="button" className="home-more" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : <>View all {runs.length} benchmarks <ArrowRightIcon /></>}
        </button>
      )}
    </Card>
  );
}

export function UnfinishedDrafts({ drafts, go }: { drafts: Dashboard['drafts']; go: (hash: string) => void }) {
  return (
    <Card withBorder className="home-panel">
      <Title order={4}>Unfinished Drafts</Title>
      {drafts.length === 0 && <Text size="sm" c="dimmed" mt="xs">Everything is kept in a version.</Text>}
      {drafts.map((p) => (
        <button key={p.id} type="button" className="home-draft" onClick={() => go(`#/p/${p.id}`)}>
          <b><span className="home-dot" /> Unsaved draft in {p.name}</b>
          <small>Last edited {ago(p.updatedAt).replace(/^J/, 'j').replace(/^Y/, 'y')} • Resume session</small>
        </button>
      ))}
    </Card>
  );
}
