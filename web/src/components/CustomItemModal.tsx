import { Button, Group, Modal, MultiSelect, SegmentedControl, Stack, TagsInput, TextInput, Textarea } from '@mantine/core';
import { useState } from 'react';
import type { Kind, PlanItem } from '../types';

const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
// same rule as the Glob type in the ToolkitSpec schema: relative, no "..", no ":"
// eslint-disable-next-line no-control-regex -- control characters are rejected on purpose
export const GLOB = /^(?![/\\~])(?!.*(^|[/\\])\.\.([/\\]|$))[^\u0000-\u001f:]{1,300}$/;
export const TOOLS = ['Read', 'Grep', 'Glob', 'Write', 'Edit', 'Bash'];
const empty = { name: '', description: '', whenToUse: '', tools: ['Read', 'Grep', 'Glob'], writeScope: [] as string[] };

interface Props {
  opened: boolean;
  onClose: () => void;
  taken: string[];
  onAdd: (kind: Kind, item: PlanItem) => void;
}

export function CustomItemModal({ opened, onClose, taken, onAdd }: Props) {
  const [kind, setKind] = useState<Kind>('agents');
  const [form, setForm] = useState(empty);
  const set = (patch: Partial<typeof empty>) => setForm({ ...form, ...patch });
  const nameError = !form.name ? null : !NAME.test(form.name) ? 'Lowercase letters, digits and “-” only' : taken.includes(form.name) ? 'This name is already used' : null;
  const scopeError = form.writeScope.every((g) => GLOB.test(g)) ? null : 'Use paths relative to the project root, without “..” or “:”';
  const ready = form.name && !nameError && !scopeError && form.description.trim() && form.whenToUse.trim();

  const submit = () => {
    onAdd(kind, {
      name: form.name,
      origin: 'custom',
      status: 'active',
      description: form.description.trim(),
      whenToUse: form.whenToUse.trim(),
      ...(kind === 'agents' && { tools: form.tools, writeScope: form.writeScope }),
      ...(kind === 'commands' && { manualOnly: true }),
    });
    setForm(empty);
    onClose();
  };

  return (
    <Modal opened={opened} onClose={onClose} title="Add a custom item" size="lg">
      <Stack>
        <SegmentedControl
          data={[
            { value: 'agents', label: 'Agent' },
            { value: 'skills', label: 'Skill' },
            { value: 'commands', label: 'Command' },
          ]}
          value={kind}
          onChange={(v) => setKind(v as Kind)}
        />
        <TextInput label="Name" placeholder="payment-guard" value={form.name} error={nameError} onChange={(e) => set({ name: e.currentTarget.value })} />
        <Textarea label="Description" maxLength={300} value={form.description} onChange={(e) => set({ description: e.currentTarget.value })} />
        <TextInput label="When to use" maxLength={300} value={form.whenToUse} onChange={(e) => set({ whenToUse: e.currentTarget.value })} />
        {kind === 'agents' && (
          <>
            <MultiSelect label="Tools" data={TOOLS} value={form.tools} onChange={(v) => set({ tools: v })} />
            <TagsInput label="Write scope (globs, empty = read-only)" placeholder="src/payment/**" value={form.writeScope} error={scopeError} onChange={(v) => set({ writeScope: v })} />
          </>
        )}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>Cancel</Button>
          <Button disabled={!ready} onClick={submit}>Add</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
