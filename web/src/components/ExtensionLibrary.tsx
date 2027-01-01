import { Alert, Anchor, Badge, Button, Card, Code, Group, Stack, Text } from '@mantine/core';
import { useEffect, useState } from 'react';
import { ApiError } from '../api';
import type { ExtensionTemplate } from '../types';
import { allExtensions, fits, hookTarget, runs, templateName } from './extensionTemplates';

interface Props {
  added: string[]; // names already in the project
  targets: string[];
  onAdd: (t: ExtensionTemplate) => void;
}

/** What can be added to a project: ready-made hooks and MCP servers, and the saved ones. */
export function ExtensionLibrary({ added, targets, onAdd }: Props) {
  const [templates, setTemplates] = useState<ExtensionTemplate[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    allExtensions().then(setTemplates).catch((e) => setError((e as ApiError).message));
  }, []);

  return (
    <Stack>
      {error && <Alert color="red">{error}</Alert>}
      <Text size="sm" c="dimmed">
        Added switched off: read what it runs, then switch it on.
      </Text>
      {templates.filter((t) => fits(t, targets)).map((t) => {
        const name = templateName(t);
        return (
          <Card key={t.id} withBorder>
            <Group justify="space-between" wrap="nowrap">
              <Group gap={8}>
                <Text fw={600}>{t.title}</Text>
                <Badge variant="light" color={t.type === 'hook' ? 'red' : 'pink'}>{t.type === 'hook' ? `${hookTarget(t.hook) === 'hermes' ? 'Hermes · ' : ''}${t.hook.event}` : 'MCP'}</Badge>
              </Group>
              <Button size="compact-sm" variant="light" aria-label={`Add ${t.title}`} disabled={added.includes(name)} onClick={() => onAdd(t)}>
                {added.includes(name) ? 'Added' : 'Add'}
              </Button>
            </Group>
            <Text size="sm">{t.description}</Text>
            <Code block my={6} style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{runs(t)}</Code>
            {t.type === 'hook' && t.hook.files?.map((f) => (
              <details key={f.path}>
                <summary><Text span size="xs">Script {f.path}</Text></summary>
                <Code block>{f.text}</Code>
              </details>
            ))}
            <Text size="xs" c="dimmed">
              {t.needs && `Needs ${t.needs}. `}
              {t.source ? <Anchor size="xs" href={t.source} target="_blank" rel="noreferrer">Source: {t.type === 'hook' && hookTarget(t.hook) === 'hermes' ? 'Hermes' : 'Claude Code'} docs</Anchor> : 'Saved by you.'}
            </Text>
          </Card>
        );
      })}
    </Stack>
  );
}
