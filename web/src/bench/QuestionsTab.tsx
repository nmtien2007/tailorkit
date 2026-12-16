import { Badge, Button, FileButton, Group, Modal, Select, Stack, Table, TagsInput, Text, Textarea, TextInput } from '@mantine/core';
import { useState } from 'react';
import type { Attempt } from './BenchPage';
import { benchApi, download, type BenchQuestion, type BenchState } from './benchApi';

const EMPTY: BenchQuestion = {
  id: '', prompt: '', reference: '', grading: 'judge', keywords_required: [], keywords_forbidden: [], rubric: '', tags: [], split: '',
};
const GRADING = [{ value: 'exact', label: 'Exact match' }, { value: 'keyword', label: 'Keywords' }, { value: 'judge', label: 'LLM judge' }];

interface Props { path: string; state: BenchState; onState: (s: BenchState) => void; attempt: Attempt }

export function QuestionsTab({ path, state, onState, attempt }: Props) {
  const [draft, setDraft] = useState<BenchQuestion | null>(null);
  const [query, setQuery] = useState('');
  const { questions, version, locked_splits: locked } = state.set;
  const tests = questions.filter((q) => q.split === 'test').length;
  const shown = questions.filter((q) => `${q.id} ${q.prompt} ${q.tags.join(' ')}`.toLowerCase().includes(query.toLowerCase()));

  const save = async (next: BenchQuestion[]) => {
    if (await attempt(async () => onState(await benchApi.save(path, version, next)))) setDraft(null);
  };
  const submit = () => save(draft!.id ? questions.map((q) => (q.id === draft!.id ? draft! : q)) : [...questions, draft!]);
  const set = (change: Partial<BenchQuestion>) => setDraft((d) => d && { ...d, ...change });

  return (
    <Stack>
      <Group justify="space-between">
        <Group gap="xs">
          <Badge variant="light">{questions.length - tests} train</Badge>
          <Badge variant="light" color="violet">{tests} test</Badge>
          {tests < 20 && <Text size="xs" c="yellow">Fewer than 20 test questions: results will be very uncertain.</Text>}
        </Group>
        <Group gap="xs">
          <FileButton accept=".csv,.json" onChange={(file) => file && attempt(async () => onState(await benchApi.importFile(path, file.name, await file.text())))}>
            {(props) => <Button {...props} variant="default">Import CSV/JSON</Button>}
          </FileButton>
          {(['csv', 'json'] as const).map((format) => (
            <Button key={format} variant="subtle" disabled={!questions.length}
              onClick={() => attempt(async () => download(`questions.${format}`, (await benchApi.exportFile(path, format)).content))}>
              Export {format.toUpperCase()}
            </Button>
          ))}
          <Button onClick={() => setDraft({ ...EMPTY })}>Add question</Button>
        </Group>
      </Group>
      <TextInput aria-label="Search questions" placeholder="Search id, question or tag" value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
      {!questions.length ? <Text c="dimmed">No questions yet. Add one or import a file.</Text> : (
        <Table highlightOnHover verticalSpacing="xs">
          <Table.Thead>
            <Table.Tr><Table.Th>ID</Table.Th><Table.Th>Question</Table.Th><Table.Th>Grading</Table.Th><Table.Th>Tags</Table.Th><Table.Th>Split</Table.Th></Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {shown.map((q) => (
              <Table.Tr key={q.id} tabIndex={0} style={{ cursor: 'pointer' }} onClick={() => setDraft(q)} onKeyDown={(e) => e.key === 'Enter' && setDraft(q)}>
                <Table.Td>{q.id}</Table.Td>
                <Table.Td><Text size="sm" lineClamp={2}>{q.prompt}</Text></Table.Td>
                <Table.Td>{GRADING.find((g) => g.value === q.grading)?.label}</Table.Td>
                <Table.Td>{q.tags.join(', ')}</Table.Td>
                <Table.Td>{q.split}{locked[q.id] ? ' 🔒' : ''}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}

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
    </Stack>
  );
}
