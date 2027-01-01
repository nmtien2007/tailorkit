import { Alert, Button, Card, Group, SegmentedControl, Stack, Table, Text, Title } from '@mantine/core';
import { useState } from 'react';
import { ApiError, projectsApi } from '../api';
import type { Answers, CodeMap, Spec } from '../types';
import { Workbench } from '../workbench/Workbench';

interface Props {
  projectId: string;
  spec: Spec;
  onChange: (s: Spec) => void;
  map: CodeMap | null;
  onMap: (m: CodeMap) => void;
  answers: Answers;
  onAnswers: (a: Answers) => void;
}

export function MapStep({ projectId, spec, onChange, map, onMap, answers, onAnswers }: Props) {
  const [busy, setBusy] = useState(false);
  const [exploring, setExploring] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const forbidden = (answers['structure.legacy'] as string[]) ?? [];

  const build = async () => {
    setBusy(true);
    setError(null);
    try {
      onMap(await projectsApi.map(projectId));
      setExploring(true);
    } catch (e) {
      setError((e as ApiError).message);
    } finally {
      setBusy(false);
    }
  };

  const toggle = (glob: string) => {
    const next = forbidden.includes(glob) ? forbidden.filter((g) => g !== glob) : [...forbidden, glob];
    const copy = { ...answers };
    if (next.length) copy['structure.legacy'] = next;
    else delete copy['structure.legacy'];
    onAnswers(copy);
  };

  return (
    <Stack>
      <Title order={2}>Codebase map (optional)</Title>
      <Group>
        <SegmentedControl
          data={[
            { value: 'none', label: 'No map' },
            { value: 'builtin', label: 'Built-in' },
            { value: 'graphify', label: 'graphify (not available yet)', disabled: true },
          ]}
          value={spec.options.codebaseMap}
          onChange={(v) => onChange({ ...spec, options: { ...spec.options, codebaseMap: v as Spec['options']['codebaseMap'] } })}
        />
        <Button variant="light" onClick={build} loading={busy}>{map ? 'Rebuild graph' : 'Show dependency graph'}</Button>
      </Group>
      <Text size="sm" c="dimmed">
        Choosing “Built-in” adds an explorer role to the plan and puts a token-budgeted <code>code_graph/codebase-map.md</code> in the zip, so the AI can pick files without scanning the whole repo. The map is a snapshot: the AI is told to trust the code if they disagree.
      </Text>
      {error && <Alert color="red">{error}</Alert>}

      {map && (
        <>
          {map.warnings.map((w) => <Alert key={w} color="yellow">{w}</Alert>)}
          {Object.keys(map.unsupported).length > 0 && (
            <Alert color="yellow" title="Languages not mapped">
              {Object.entries(map.unsupported).map(([lang, n]) => `${lang}: ${n} files`).join(', ')}
            </Alert>
          )}
          <Button size="md" onClick={() => setExploring(true)}>Open the map explorer →</Button>
          {exploring && <Workbench map={map} project={spec.project.path} projectName={spec.project.name ?? 'project'} onClose={() => setExploring(false)} />}
          <Card withBorder>
            <Text fw={600} mb="xs">Mark legacy or do-not-edit areas</Text>
            <Table fz="sm">
              <Table.Thead>
                <Table.Tr><Table.Th>Module</Table.Th><Table.Th>Files</Table.Th><Table.Th>Symbols</Table.Th><Table.Th /></Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {map.modules.map((m) => {
                  const glob = m.path ? `${m.path}/**` : null;
                  const marked = !!glob && forbidden.includes(glob);
                  return (
                    <Table.Tr key={m.name}>
                      <Table.Td>{m.path || '(project root)'}</Table.Td>
                      <Table.Td>{m.files}</Table.Td>
                      <Table.Td>{m.symbols}</Table.Td>
                      <Table.Td ta="right">
                        {glob && (
                          <Button size="compact-xs" variant={marked ? 'filled' : 'default'} color={marked ? 'red' : undefined} onClick={() => toggle(glob)}>
                            {marked ? 'Do not edit ✓' : 'Mark do-not-edit'}
                          </Button>
                        )}
                      </Table.Td>
                    </Table.Tr>
                  );
                })}
              </Table.Tbody>
            </Table>
          </Card>
          {map.cycles.length > 0 && (
            <Alert color="orange" title={`Dependency cycles (${map.cycles.length}${map.cycles.length === 20 ? '+' : ''})`}>
              {map.cycles.slice(0, 8).map((c) => <Text key={c.join()} size="xs">{c.join(' → ')}</Text>)}
            </Alert>
          )}
        </>
      )}
    </Stack>
  );
}
