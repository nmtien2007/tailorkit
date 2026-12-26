import { Alert, Badge, Card, Checkbox, Group, SimpleGrid, Stack, Table, TagsInput, Text, TextInput, Title } from '@mantine/core';
import type { Facts, ScanData, Sourced, Spec } from '../types';

export function ScanStep({ scan, spec, onChange }: { scan: ScanData; spec: Spec; onChange: (s: Spec) => void }) {
  const facts = spec.project.facts;
  const setFacts = (patch: Partial<Facts>) => onChange({ ...spec, project: { ...spec.project, facts: { ...facts, ...patch } } });
  const existing = spec.existingToolkit ?? [];
  const arch = Object.entries(spec.architecture ?? {}).filter(([, v]) => (v as Sourced)?.value !== undefined) as [string, Sourced][];
  const skipped = Object.entries(scan.skipped).filter(([, n]) => n > 0);

  return (
    <Stack>
      <Title order={2}>Scan results</Title>
      <Text c="dimmed">Check what was detected and correct anything that is wrong.</Text>

      {existing.length > 0 && (
        <Alert color="blue" title="This project already has AI configuration">
          Your agents, skills and commands are used as they are in the plan and the simulation, where you can edit them. Nothing is added unless you switch it on. Your files are never overwritten: edited copies go to <code>.claude/_merge/</code> in the zip with a diff.
          <Table mt="sm" fz="xs">
            <Table.Thead>
              <Table.Tr><Table.Th>Kind</Table.Th><Table.Th>Name</Table.Th><Table.Th>File</Table.Th><Table.Th>References (? = inferred)</Table.Th></Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {existing.map((i) => (
                <Table.Tr key={i.path}>
                  <Table.Td>{i.kind}</Table.Td>
                  <Table.Td>{i.name}</Table.Td>
                  <Table.Td>{i.path}</Table.Td>
                  <Table.Td>{i.references?.map((r) => r.name + (r.type === 'inferred' ? '?' : '')).join(', ')}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Alert>
      )}

      <SimpleGrid cols={{ base: 1, md: 2 }}>
        <Card withBorder>
          <Stack gap="xs">
            <Text fw={600}>Stack</Text>
            <Group gap="xs">
              {facts.languages.map((l) => <Badge key={l.name} variant="light">{l.name} {Math.round(l.share * 100)}%</Badge>)}
            </Group>
            <TagsInput label="Frameworks" value={facts.frameworks ?? []} onChange={(v) => setFacts({ frameworks: [...new Set(v)] })} />
            <TagsInput label="Package managers" value={facts.packageManagers ?? []} onChange={(v) => setFacts({ packageManagers: [...new Set(v)] })} />
            <Checkbox label="Monorepo" checked={!!facts.monorepo} onChange={(e) => setFacts({ monorepo: e.currentTarget.checked })} />
            <Checkbox label="Has database migrations" checked={!!facts.hasMigrations} onChange={(e) => setFacts({ hasMigrations: e.currentTarget.checked })} />
            <Checkbox label="Has tests" checked={!!facts.tests?.present} onChange={(e) => setFacts({ tests: { ...facts.tests, present: e.currentTarget.checked } })} />
          </Stack>
        </Card>
        <Card withBorder>
          <Stack gap="xs">
            <Text fw={600}>Commands</Text>
            {(['build', 'test', 'lint', 'run'] as const).map((key) => (
              <TextInput
                key={key}
                label={key}
                rightSectionWidth={90}
                rightSection={!facts.commands?.[key] && <Badge size="xs" color="yellow" variant="light">uncertain</Badge>}
                value={facts.commands?.[key] ?? ''}
                onChange={(e) => setFacts({ commands: { ...facts.commands, [key]: e.currentTarget.value || null } })}
              />
            ))}
          </Stack>
        </Card>
        <Card withBorder>
          <Text fw={600} mb="xs">Size and structure</Text>
          <Text size="sm">
            {facts.stats?.files ?? 0} files, {(facts.stats?.loc ?? 0).toLocaleString()} lines{facts.stats?.sampled ? ' (sampled)' : ''}
          </Text>
          <Text size="sm">CI: {facts.ci?.join(', ') || 'none detected'}</Text>
          <Text size="sm">Test frameworks: {facts.tests?.frameworks?.join(', ') || 'none detected'}</Text>
          <Text size="sm" mt="xs">Modules:</Text>
          {facts.modules?.length ? facts.modules.slice(0, 20).map((m) => <Text key={m.path} size="xs" c="dimmed">{m.path}</Text>) : <Text size="xs" c="dimmed">none detected</Text>}
        </Card>
        <Card withBorder>
          <Text fw={600} mb="xs">Architecture hints</Text>
          {arch.length === 0 && <Text size="sm" c="dimmed">Nothing detected. You will be asked in step 5.</Text>}
          {arch.map(([key, s]) => (
            <Group key={key} gap="xs" mb={4}>
              <Text size="sm">{key}: <b>{String(s.value)}</b></Text>
              <Badge size="sm" variant="light" color={s.source === 'detected' && (s.confidence ?? 0) >= 0.6 ? 'teal' : 'yellow'}>
                {s.source === 'detected' && (s.confidence ?? 0) >= 0.6 ? 'detected' : 'uncertain'}
              </Badge>
              {s.evidence && <Text size="xs" c="dimmed">{s.evidence.join('; ')}</Text>}
            </Group>
          ))}
        </Card>
      </SimpleGrid>

      {(scan.warnings.length > 0 || skipped.length > 0) && (
        <Alert color="yellow" title="Scan notes">
          {scan.warnings.map((w) => <Text key={w} size="sm">{w}</Text>)}
          {skipped.length > 0 && <Text size="sm">Not read: {skipped.map(([k, n]) => `${n} ${k.replace(/_/g, ' ')}`).join(', ')}.</Text>}
        </Alert>
      )}
    </Stack>
  );
}
