import { Alert, Button, Card, Group, Loader, Modal, Pagination, SimpleGrid, Stack, Text, TextInput, Title } from '@mantine/core';
import { useDebouncedValue } from '@mantine/hooks';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, projectsApi } from '../api';
import { BoxIcon, CompassIcon, PlusIcon, SearchIcon } from '../components/icons';
import { moveOldDrafts } from '../draft';
import { savesSettled } from '../project/useAutosave';
import { AppTabs } from '../AppTabs';
import { ConnectedPill, PageFooter } from '../PageParts';
import { Shell } from '../Shell';
import type { Dashboard, ProjectSummary } from '../types';
import { AddProject } from './AddProject';
import { percent } from './format';
import { ProjectCard } from './ProjectCard';
import { RecentRuns, UnfinishedDrafts } from './SidePanels';

const FEATURES = [
  { icon: <SearchIcon size={22} />, color: 'brand', title: 'Scan', text: 'Detects languages, frameworks and commands' },
  { icon: <CompassIcon size={22} />, color: 'blue', title: 'Map', text: 'Builds a graph of your codebase' },
  { icon: <BoxIcon size={22} />, color: 'teal', title: 'Export', text: 'Generates a ready-to-use agent toolkit' },
];

function Stat({ label, value, note, color }: { label: string; value: string | number; note: string; color?: string }) {
  return (
    <Card withBorder className="home-stat">
      <Text c="dimmed" fw={500}>{label}</Text>
      <Text className="home-stat-value" c={color}>{value}</Text>
      <Text size="sm" c="dimmed">{note}</Text>
    </Card>
  );
}

export function Home({ go }: { go: (hash: string) => void }) {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');

  const [page, setPage] = useState(1);
  const [search] = useDebouncedValue(query.trim(), 250);
  const asked = useRef(0); // an older answer that arrives late is dropped

  const load = useCallback(async () => {
    const mine = ++asked.current;
    try {
      await savesSettled();
      await moveOldDrafts();
      const next = await projectsApi.dashboard(page, search);
      if (mine !== asked.current) return;
      setData(next);
      setPage(next.page);
    } catch (e) {
      setError((e as ApiError).message);
    }
  }, [page, search]);

  useEffect(() => { void load(); }, [load]);

  /** Runs a change to the list, then reads it again. */
  const attempt = async (work: () => Promise<unknown>) => {
    setError(null);
    try {
      await work();
    } catch (e) {
      setError((e as ApiError).message);
    }
    await load();
  };

  const rename = (p: ProjectSummary) => {
    const name = window.prompt('Project name', p.name)?.trim();
    if (name && name !== p.name) void attempt(() => projectsApi.change(p.id, { name }));
  };
  const relink = (p: ProjectSummary) => {
    const path = window.prompt('Where is the project folder now?', p.path)?.trim();
    if (path) void attempt(() => projectsApi.change(p.id, { path }));
  };
  const remove = (p: ProjectSummary) => {
    if (window.confirm(`Delete the saved work for "${p.name}"? The project folder itself is not touched.`)) {
      void attempt(() => projectsApi.remove(p.id));
    }
  };

  const open = (id: string) => go(`#/p/${id}`);
  const empty = data?.total === 0;
  const needle = query.trim().toLowerCase();
  const matches = (...texts: (string | null)[]) => texts.some((t) => t?.toLowerCase().includes(needle));
  const drafts = data?.drafts.filter((p) => matches(p.name, p.path, p.language, p.framework)) ?? [];
  const runs = data?.runs.filter((r) => matches(r.project, r.model, r.verdict)) ?? [];
  const totals = data?.totals;
  const overBudget = !!totals?.monthlyBudget && totals.spentThisMonth > totals.monthlyBudget;

  return (
    <Shell
      tabs={<AppTabs current="home" go={go} />}
      actions={data && <ConnectedPill />}
      primary={data && !empty && <Button leftSection={<PlusIcon />} onClick={() => setAdding(true)}>New Project</Button>}
    >
      <div className="home page-enter">
        {error && <Alert color="red" withCloseButton onClose={() => setError(null)}>{error}</Alert>}
        {!data && !error && <Group justify="center" pt="xl"><Loader /></Group>}

        {empty && (
          <>
            <Stack gap="xs" align="center" ta="center">
              <Title order={1} className="hero-title">Tailor an AI toolkit to <span className="hero-accent">your project</span></Title>
              <Text c="dimmed" size="lg">Pick a project folder on this machine. Tailorkit only reads it, never writes.</Text>
            </Stack>
            <AddProject onAdded={open} browse />
            <SimpleGrid cols={{ base: 1, sm: 3 }}>
              {FEATURES.map((f) => (
                <Card key={f.title} withBorder>
                  <div className="feature-icon" style={{ color: `var(--mantine-color-${f.color}-5)`, background: `var(--mantine-color-${f.color}-light)` }}>{f.icon}</div>
                  <Text fw={600} mt="md">{f.title}</Text>
                  <Text size="sm" c="dimmed">{f.text}</Text>
                </Card>
              ))}
            </SimpleGrid>
          </>
        )}

        {data && totals && !empty && (
          <>
            <div className="home-welcome">
              <div>
                <Title order={1}>Welcome back</Title>
                <Text c="dimmed" size="lg">Pick a workspace session to resume or scan a new repository.</Text>
              </div>
              <TextInput size="lg" radius="md" className="home-search" aria-label="Search projects or sessions" placeholder="Search projects or sessions…"
                leftSection={<SearchIcon size={18} />} value={query} onChange={(e) => { setQuery(e.currentTarget.value); setPage(1); }} />
            </div>

            <div className="home-stats">
              <Stat label="Projects" value={data.total} note="All cached locally" />
              <Stat label="Saved Versions" value={totals.versions} note={`${totals.savedToday} saved today`} />
              <Stat label="Avg Tokens vs Native" value={totals.saving === null ? '—' : percent(totals.saving, 1)}
                color={totals.saving === null ? undefined : totals.saving <= 0 ? 'teal' : 'orange'}
                note={totals.saving === null ? 'No full benchmark yet' : 'vs Claude native'} />
              <Stat label="Benchmark Spent" value={`$${totals.spent.toFixed(2)}`} color={overBudget ? 'orange' : undefined}
                note={overBudget ? `$${totals.spentThisMonth.toFixed(2)} this month, budget $${totals.monthlyBudget.toFixed(2)}` : `Across ${totals.runs} ${totals.runs === 1 ? 'run' : 'runs'}`} />
            </div>

            <div className="home-columns">
              <section>
                <Title order={3}>Recent Workspaces</Title>
                <Text c="dimmed">Your local SQLite-tracked repositories</Text>
                {data.projects.length === 0 && <Text c="dimmed" mt="lg">No project matches “{query}”.</Text>}
                <div className="home-grid">
                  {data.projects.map((p) => (
                    <ProjectCard key={p.id} project={p} primary={p.id === data.latestId} onOpen={() => open(p.id)}
                      onRename={() => rename(p)} onRelink={() => relink(p)} onRemove={() => remove(p)} />
                  ))}
                </div>
                {data.pages > 1 && (
                  <Group justify="center" mt="lg">
                    <Pagination total={data.pages} value={page} onChange={setPage} getControlProps={(control) => ({ 'aria-label': `${control} page` })} />
                  </Group>
                )}
              </section>
              <aside>
                <RecentRuns runs={runs} go={go} />
                <UnfinishedDrafts drafts={drafts} go={go} />
              </aside>
            </div>
          </>
        )}

        {data && <PageFooter />}
      </div>
      <Modal opened={adding} onClose={() => setAdding(false)} title="New project" size="xl">
        <Stack>
          <AddProject onAdded={open} browse />
        </Stack>
      </Modal>
    </Shell>
  );
}
