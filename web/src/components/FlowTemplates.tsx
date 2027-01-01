import { Button, Group, Modal, Radio, Stack, Text } from '@mantine/core';
import { useEffect, useState } from 'react';
import { ApiError, templatesApi } from '../api';
import { applyTemplate } from '../overrides';
import type { Overrides, Plan, SavedTemplate } from '../types';
import { chosenTemplate, forgetTemplate } from './pendingTemplate';

interface Props {
  plan: Plan;
  overrides: Overrides;
  onApply: (next: Overrides, summary: string) => void;
}

const names = (label: string, list: string[]) => (list.length ? `${label}: ${list.join(', ')}.` : '');

/** The button on the Plan step, and the window that says what a template would change before it does. */
export function FlowTemplates({ plan, overrides, onApply }: Props) {
  const [opened, setOpened] = useState(() => chosenTemplate() !== null);
  const [picked, setPicked] = useState(() => chosenTemplate() ?? '');
  const [list, setList] = useState<SavedTemplate[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    forgetTemplate();
    if (!opened) return;
    templatesApi.list()
      .then((res) => setList([...res.builtin, ...res.saved.filter((t) => t.type === 'flow')]))
      .catch((e) => setError((e as ApiError).message));
  }, [opened]);

  const template = list.find((t) => t.id === picked);
  const result = template && applyTemplate(overrides, plan, template.items);
  const changes = result ? result.added.length + result.replaced.length : 0;

  return (
    <>
      <Button variant="light" onClick={() => setOpened(true)}>Use flow template</Button>
      <Modal opened={opened} onClose={() => setOpened(false)} title="Use a flow template" size="lg">
        <Stack>
          {error && <Text c="red" size="sm">{error}</Text>}
          <Radio.Group value={picked} onChange={setPicked}>
            <Stack gap="sm">
              {list.map((t) => <Radio key={t.id} value={t.id} label={t.name} description={t.description ?? `${t.items.length} saved items`} />)}
            </Stack>
          </Radio.Group>
          {result && (
            <Text size="sm" c="dimmed">
              {[names('Adds', result.added), names('Replaces the suggested', result.replaced), names('Keeps your own', result.skipped)].filter(Boolean).join(' ')}
            </Text>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setOpened(false)}>Cancel</Button>
            <Button
              disabled={!changes}
              onClick={() => {
                onApply(result!.overrides, `“${template!.name}” applied: ${changes} items.`);
                setOpened(false);
              }}
            >
              Apply
            </Button>
          </Group>
        </Stack>
      </Modal>
    </>
  );
}
