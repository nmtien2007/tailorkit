import { Accordion, Alert, Badge, Button, Group, NumberInput, Select, Stack, TagsInput, Text, Title } from '@mantine/core';
import type { Answers, Question } from '../types';

export function QuestionsStep({ questions, answers, onChange }: { questions: Question[]; answers: Answers; onChange: (a: Answers) => void }) {
  const shown = questions.filter((q) => q.mode !== 'hidden');
  const groups = [...new Set(shown.map((q) => q.group))];

  const set = (id: string, value: unknown) => {
    const next = { ...answers };
    if (value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) delete next[id];
    else next[id] = value;
    onChange(next);
  };

  const field = (q: Question) => {
    const value = answers[q.id];
    if (q.type === 'number') {
      return <NumberInput min={0} placeholder={`default: ${q.default}`} value={(value as number) ?? ''} onChange={(v) => set(q.id, v === '' ? null : Number(v))} />;
    }
    if (q.type === 'list') {
      // conventions are free sentences, so commas must not split them
      return (
        <TagsInput
          placeholder="Type and press Enter"
          splitChars={q.id === 'quality.conventions' ? [] : [',']}
          value={(value as string[]) ?? []}
          onChange={(v) => set(q.id, v)}
        />
      );
    }
    return (
      <Select
        clearable
        placeholder={q.default ? `default: ${q.default}` : 'Skip'}
        data={q.options ?? []}
        value={(value as string) ?? null}
        onChange={(v) => set(q.id, v)}
      />
    );
  };

  return (
    <Stack>
      <Title order={2}>Technical questions</Title>
      <Text c="dimmed">Every question is optional. Skipped ones use the default. Answers become decisions in the project wiki.</Text>
      {shown.length === 0 && <Alert>Loading questions…</Alert>}
      <Accordion multiple defaultValue={['architecture', 'solid', 'structure', 'patterns', 'quality', 'process']} variant="separated">
        {groups.map((group) => (
          <Accordion.Item key={group} value={group}>
            <Accordion.Control tt="capitalize">{group}</Accordion.Control>
            <Accordion.Panel>
              <Stack>
                {shown.filter((q) => q.group === group).map((q) => (
                  <Stack key={q.id} gap={4} maw={640}>
                    <Group gap="xs">
                      <Text size="sm" fw={500}>{q.ask}</Text>
                      {answers[q.id] !== undefined && <Badge size="xs" color="teal">answered</Badge>}
                    </Group>
                    {q.mode === 'confirm' && (
                      <Group gap="xs">
                        <Text size="xs" c="dimmed">
                          Confidence {Math.round((q.confidence ?? 0) * 100)}%. {q.evidence?.join('; ')}
                        </Text>
                        {answers[q.id] === undefined && (
                          <Button size="compact-xs" onClick={() => set(q.id, q.suggested)}>Yes, it is {q.suggested}</Button>
                        )}
                      </Group>
                    )}
                    {field(q)}
                  </Stack>
                ))}
              </Stack>
            </Accordion.Panel>
          </Accordion.Item>
        ))}
      </Accordion>
    </Stack>
  );
}
