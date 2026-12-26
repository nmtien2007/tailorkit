import { ActionIcon, Alert, Badge, Button, FileButton, Group, Indicator, Menu, Modal, Select, Stack, Table, TagsInput, Text, Textarea, TextInput } from '@mantine/core';
import { useState } from 'react';
import type { Attempt } from './BenchPage';
import { benchApi, download, type BenchQuestion, type BenchState } from './benchApi';
import { EmptyState, Panel } from './shared';
import { DownloadIcon, FileQuestionIcon, LockIcon, PlusIcon, SearchIcon, SlidersIcon, UploadIcon, WarningIcon } from '../components/icons';

const EMPTY: BenchQuestion = {
  id: '', prompt: '', reference: '', grading: 'judge', keywords_required: [], keywords_forbidden: [], rubric: '', tags: [], split: '',
};
const GRADING = [{ value: 'exact', label: 'Exact match' }, { value: 'keyword', label: 'Keywords' }, { value: 'judge', label: 'LLM judge' }];

interface Props { path: string; state: BenchState; onState: (s: BenchState) => void; attempt: Attempt }

export function QuestionsTab({ path, state, onState, attempt }: Props) {
  const [draft, setDraft] = useState<BenchQuestion | null>(null);
  const [query, setQuery] = useState('');
  const [splitFilter, setSplitFilter] = useState('');
  const [gradingFilter, setGradingFilter] = useState('');
  const { questions, version, locked_splits: locked } = state.set;
  const tests = questions.filter((q) => q.split === 'test').length;
  const shown = questions.filter((q) => `${q.id} ${q.prompt} ${q.tags.join(' ')}`.toLowerCase().includes(query.toLowerCase())
    && (!splitFilter || q.split === splitFilter) && (!gradingFilter || q.grading === gradingFilter));
  const filtered = !!(splitFilter || gradingFilter);
  const clearFilters = () => { setQuery(''); setSplitFilter(''); setGradingFilter(''); };

  const save = async (next: BenchQuestion[]) => {
    if (await attempt(async () => onState(await benchApi.save(path, version, next)))) setDraft(null);
  };
  const submit = () => save(draft!.id ? questions.map((q) => (q.id === draft!.id ? draft! : q)) : [...questions, draft!]);
  const set = (change: Partial<BenchQuestion>) => setDraft((d) => d && { ...d, ...change });

  const importButton = (
    <FileButton accept=".csv,.json" onChange={(file) => file && attempt(async () => onState(await benchApi.importFile(path, file.name, await file.text())))}>
      {(props) => <Button {...props} size="xs" variant="default" leftSection={<UploadIcon />}>Import CSV/JSON</Button>}
    </FileButton>
  );
  const addButton = <Button size="xs" leftSection={<PlusIcon />} onClick={() => setDraft({ ...EMPTY })}>Add question</Button>;
  const option = (label: string, value: string, current: string, pick: (v: string) => void) => (
    <Menu.Item key={value} onClick={() => pick(value)} rightSection={value === current ? '✓' : null}>{label}</Menu.Item>
  );

  return (
    <>
      <Panel>
        <Stack className="bm-toolbar">
          <Group justify="space-between">
            <Group gap="xs">
              <Badge variant="default" size="lg" radius="xl">{questions.length - tests} train</Badge>
              <Badge variant="default" size="lg" radius="xl">{tests} test</Badge>
              {tests < 20 && (
                <Alert color="yellow" variant="light" icon={<WarningIcon />} className="bm-warning">
                  Fewer than 20 test questions: results will be very uncertain.
                </Alert>
              )}
            </Group>
            <Group gap="xs">
              {importButton}
              {(['csv', 'json'] as const).map((format) => (
                <Button key={format} size="xs" variant="default" leftSection={<DownloadIcon />} disabled={!questions.length}
                  onClick={() => attempt(async () => download(`questions.${format}`, (await benchApi.exportFile(path, format)).content))}>
                  Export {format.toUpperCase()}
                </Button>
              ))}
              {addButton}
            </Group>
          </Group>
          <Group gap="xs" wrap="nowrap">
            <TextInput flex={1} size="md" aria-label="Search questions" placeholder="Search id, question or tag..." leftSection={<SearchIcon />}
              value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
            <Menu position="bottom-end" width={200}>
              <Menu.Target>
                <Indicator disabled={!filtered}>
                  <ActionIcon variant="default" size={42} aria-label="Filter questions"><SlidersIcon size={18} /></ActionIcon>
                </Indicator>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Label>Split</Menu.Label>
                {[['All', ''], ['Train', 'train'], ['Test', 'test']].map(([label, v]) => option(label, v, splitFilter, setSplitFilter))}
                <Menu.Label>Grading</Menu.Label>
                {[{ value: '', label: 'All' }, ...GRADING].map((g) => option(g.label, g.value, gradingFilter, setGradingFilter))}
              </Menu.Dropdown>
            </Menu>
          </Group>
        </Stack>
        {!questions.length ? (
          <EmptyState icon={<FileQuestionIcon size={38} />} title="No questions yet"
            text="Add your first benchmark question or import a CSV/JSON dataset to start comparing Claude native vs. your Tailorkit.">
            {addButton}
            {importButton}
          </EmptyState>
        ) : !shown.length ? (
          <EmptyState icon={<SearchIcon size={34} />} title="No matching questions" text="Nothing matches this search and filter.">
            <Button variant="default" onClick={clearFilters}>Clear search and filters</Button>
          </EmptyState>
        ) : (
          <Table.ScrollContainer minWidth={640}>
            <Table highlightOnHover verticalSpacing="sm" horizontalSpacing="lg">
              <Table.Thead>
                <Table.Tr><Table.Th>ID</Table.Th><Table.Th>Question</Table.Th><Table.Th>Grading</Table.Th><Table.Th>Tags</Table.Th><Table.Th>Split</Table.Th></Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {shown.map((q) => (
                  <Table.Tr key={q.id} tabIndex={0} style={{ cursor: 'pointer' }} onClick={() => setDraft(q)} onKeyDown={(e) => e.key === 'Enter' && setDraft(q)}>
                    <Table.Td><Text size="sm" ff="monospace" c="dimmed">{q.id}</Text></Table.Td>
                    <Table.Td w="50%"><Text size="sm" lineClamp={2}>{q.prompt}</Text></Table.Td>
                    <Table.Td>{GRADING.find((g) => g.value === q.grading)?.label}</Table.Td>
                    <Table.Td><Group gap={4}>{q.tags.map((t) => <Badge key={t} variant="default" tt="none">{t}</Badge>)}</Group></Table.Td>
                    <Table.Td>
                      {q.split && (
                        <Badge variant="light" color={q.split === 'test' ? 'violet' : 'blue'} rightSection={locked[q.id] ? <LockIcon size={10} /> : undefined}>
                          {q.split}
                        </Badge>
                      )}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Panel>

      <Modal opened={!!draft} onClose={() => setDraft(null)} title={draft?.id ? `Question ${draft.id}` : 'New question'} size="lg">
        {draft && (
          <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
            <Stack>
              <Textarea label="Question" required autosize minRows={2} value={draft.prompt} onChange={(e) => set({ prompt: e.currentTarget.value })} />
              <Select label="Grading" data={GRADING} allowDeselect={false} value={draft.grading} onChange={(v) => set({ grading: v as BenchQuestion['grading'] })} />
              <Textarea label="Reference answer" required={draft.grading !== 'keyword'} autosize minRows={2} value={draft.reference} onChange={(e) => set({ reference: e.currentTarget.value })} />
              {draft.grading === 'keyword' && (
                <>
                  <TagsInput label="Required keywords" description="Press Enter after each one" value={draft.keywords_required} onChange={(v) => set({ keywords_required: v })} />
                  <TagsInput label="Forbidden keywords" value={draft.keywords_forbidden} onChange={(v) => set({ keywords_forbidden: v })} />
                </>
              )}
              {draft.grading === 'judge' && (
                <Textarea label="Rubric (optional)" description="Replaces the shared rubric for this question" autosize value={draft.rubric} onChange={(e) => set({ rubric: e.currentTarget.value })} />
              )}
              <TagsInput label="Tags" value={draft.tags} onChange={(v) => set({ tags: v })} />
              <Select label="Split" allowDeselect={false} disabled={!!locked[draft.id]}
                description={locked[draft.id] ? 'Locked since the first run' : undefined}
                data={[{ value: 'auto', label: 'Automatic (80/20)' }, { value: 'train', label: 'Train' }, { value: 'test', label: 'Test (held out)' }]}
                value={draft.split || 'auto'} onChange={(v) => set({ split: (v === 'auto' ? '' : v) as BenchQuestion['split'] })} />
              <Group justify="space-between">
                {draft.id ? <Button color="red" variant="subtle" onClick={() => window.confirm(`Delete ${draft.id}?`) && save(questions.filter((q) => q.id !== draft.id))}>Delete</Button> : <span />}
                <Button type="submit">Save</Button>
              </Group>
            </Stack>
          </form>
        )}
      </Modal>
    </>
  );
}
