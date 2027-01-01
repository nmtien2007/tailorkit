import { Button, Card, Group, Text } from '@mantine/core';
import { useEffect, useState } from 'react';
import { api } from '../api';
import type { ExtensionTemplate, Overrides } from '../types';
import { addedNames, fits, hookTarget, templateName, withTemplate } from './extensionTemplates';

interface Props {
  overrides: Overrides;
  onOverrides: (o: Overrides) => void;
  projectPath: string;
  autonomy?: string;
  targets: string[];
}

/** Library entries that fit what is in the project. Nothing is added until asked for. */
export function Suggestions({ overrides, onOverrides, projectPath, autonomy, targets }: Props) {
  const [found, setFound] = useState<{ template: ExtensionTemplate; reason: string }[]>([]);
  useEffect(() => {
    let stale = false;
    Promise.all([api.extensionTemplates(), api.extensionSuggestions(projectPath, autonomy)])
      .then(([{ templates }, { suggestions }]) => {
        if (stale) return;
        setFound(suggestions.flatMap(({ id, reason }) => templates.filter((t) => t.id === id).map((template) => ({ template, reason }))));
      })
      .catch(() => {}); // only a help: the library and the forms work without it
    return () => { stale = true; };
  }, [projectPath, autonomy]);

  const added = addedNames(overrides);
  const open = found.filter(({ template }) => fits(template, targets) && !added.includes(templateName(template)));
  if (!open.length) return null;
  return (
    <Card withBorder>
      <Text fw={600}>Suggested for this project ({open.length})</Text>
      <Text size="xs" c="dimmed" mb="xs">Added switched off: read what it runs, then switch it on.</Text>
      {open.map(({ template: t, reason }) => (
        <Group key={t.id} justify="space-between" wrap="nowrap" py={4}>
          <div>
            <Text size="sm" fw={500}>{t.title} <Text span size="xs" c="dimmed">{t.type === 'hook' ? (hookTarget(t.hook) === 'hermes' ? 'Hermes hook' : 'hook') : 'MCP'}</Text></Text>
            <Text size="xs" c="dimmed">{reason}. Needs {t.needs}.</Text>
          </div>
          <Button size="compact-sm" variant="light" aria-label={`Add suggested ${t.title}`} onClick={() => onOverrides(withTemplate(overrides, t))}>Add</Button>
        </Group>
      ))}
    </Card>
  );
}
