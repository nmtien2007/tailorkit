import { Alert, Button, Divider, Group, NumberInput, SegmentedControl, Select, SimpleGrid, Stack, TagsInput, Text } from '@mantine/core';
import { useState } from 'react';
import { useSettings } from '../settings';
import type { Toolkit } from '../useToolkit';
import type { Attempt } from './BenchPage';
import { benchApi, type BenchState, type JobStatus, type RunSettings, type Source, type Toolkits } from './benchApi';
import { Panel } from './shared';

const MODELS = ['haiku', 'sonnet', 'opus'];
const DEFAULTS: RunSettings = {
  model: 'sonnet', judgeModel: 'haiku', repeats: 3, concurrency: 4, costCap: 20, threshold: 90, timeout: 300, maxTurns: 25,
  exclude: [], allow: [], dryRun: false,
};

interface Props { path: string; toolkit: Toolkit; found: Toolkits | null; state: BenchState; running: boolean; onJob: (j: JobStatus) => void; attempt: Attempt }

export function RunTab({ path, toolkit, found, state, running, onJob, attempt }: Props) {
  const { bench } = useSettings();
  const [settings, setSettings] = useState<RunSettings>({ ...DEFAULTS, ...bench });
  const set = (change: Partial<RunSettings>) => setSettings((s) => ({ ...s, ...change }));
  const estimate = state.history.find((h) => h.estimatedFullCost != null)?.estimatedFullCost;
  const [source, setSource] = useState<Source>('preview');
  const spec = toolkit.spec;

  // never run on anything but what is on screen: wait while the Preview is being rebuilt
  const pending = !found || (source === 'preview' && (toolkit.loading || !spec));
  const problem = source === 'preview' ? toolkit.error ?? found?.preview.error : found?.installed.error;
  const clashes = found?.preview.clashes ?? [];
  const blocked = running || pending || !!problem || !state.set.questions.length;
  const start = (dryRun: boolean) => attempt(async () => onJob(await benchApi.run(path, { ...settings, dryRun }, source, spec)));

  const number = (label: string, key: 'concurrency' | 'costCap' | 'threshold' | 'timeout' | 'maxTurns', min: number, max?: number, description?: string) => (
    <NumberInput label={label} description={description} min={min} max={max} value={settings[key]} onChange={(v) => typeof v === 'number' && set({ [key]: v })} />
  );

  return (
    <Panel>
      <Stack className="bm-section">
        <Text className="ev-label">What to test</Text>
        <SegmentedControl w="fit-content" value={source} onChange={(v) => setSource(v as Source)}
          data={[{ value: 'preview', label: 'Current Preview' }, { value: 'installed', label: 'Installed in project', disabled: !found?.installed.files }]} />
        <Text size="sm" c="dimmed">
          {pending
            ? 'Reading the toolkit…'
            : source === 'preview'
              ? `${found.preview.files} files from your current Preview, added only to a temporary copy of the project.`
              : `${found.installed.files} toolkit files installed in the project. The native side gets the project without them.`}
        </Text>
        {problem && <Alert color="yellow" title="This toolkit cannot be tested">{problem}</Alert>}
        {source === 'preview' && clashes.length > 0 && (
          <Alert color="yellow" title={`${clashes.length} file(s) already exist in your project`}>
            The Tailorkit side uses the new version instead of yours, without merging: {clashes.join(', ')}
          </Alert>
        )}
      </Stack>
      <Divider />
      <Stack className="bm-section">
        <Text className="ev-label">Models and scoring</Text>
        <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }}>
          <Select label="Model (both sides)" data={MODELS} allowDeselect={false} value={settings.model} onChange={(v) => set({ model: v! })} />
          <Select label="Judge model" data={MODELS} allowDeselect={false} value={settings.judgeModel} onChange={(v) => set({ judgeModel: v! })} />
          <Select label="Repeats" data={['1', '3', '5']} allowDeselect={false} value={String(settings.repeats)} onChange={(v) => set({ repeats: Number(v) })} />
          {number('Pass threshold (%)', 'threshold', 0, 100, 'Tailorkit accuracy on the test questions')}
        </SimpleGrid>
      </Stack>
      <Divider />
      <Stack className="bm-section">
        <Text className="ev-label">Limits</Text>
        <SimpleGrid cols={{ base: 1, sm: 2, md: 4 }}>
          {number('Cost cap (USD)', 'costCap', 0.01, undefined, 'The run stops here; answers in flight may exceed it')}
          {number('Answers in parallel', 'concurrency', 1, 8)}
          {number('Timeout per answer (seconds)', 'timeout', 10)}
          {number('Max tool turns', 'maxTurns', 1)}
        </SimpleGrid>
      </Stack>
      <Divider />
      <Stack className="bm-section">
        <Text className="ev-label">Sandbox</Text>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <TagsInput label="Exclude from the sandbox" description="Glob patterns, e.g. your answers file" value={settings.exclude} onChange={(v) => set({ exclude: v })} />
          <TagsInput label="Allow secret-named files" description="Excluded by default, e.g. .env.test" value={settings.allow} onChange={(v) => set({ allow: v })} />
        </SimpleGrid>
      </Stack>
      <Divider />
      <Group justify="space-between" className="bm-section">
        <Text size="sm" c="dimmed">
          {!state.set.questions.length
            ? 'Add questions first.'
            : estimate != null ? `Last dry run estimated $${estimate.toFixed(2)} for a full run.` : 'Do a dry run first to estimate the cost.'}
        </Text>
        <Group>
          <Button variant="default" disabled={blocked} onClick={() => start(true)}>Dry run (5 questions)</Button>
          <Button disabled={blocked} onClick={() => start(false)}>Start run (up to ${settings.costCap})</Button>
        </Group>
      </Group>
    </Panel>
  );
}
