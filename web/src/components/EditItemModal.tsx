import { Button, Group, Modal, MultiSelect, Stack, TagsInput, Text, TextInput, Textarea } from '@mantine/core';
import { useState } from 'react';
import type { ItemEdit, Kind, PlanItem } from '../types';
import { GLOB, TOOLS } from './CustomItemModal';

const MAX_BODY = 20000;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

interface Props {
  kind: Kind;
  item: PlanItem;
  suggested: string;
  onClose: () => void;
  onSave: (edit: ItemEdit | null) => void;
}

/** Mounted only while open, so the form always starts from the current item. */
export function EditItemModal({ kind, item, suggested, onClose, onSave }: Props) {
  const initial = {
    description: item.description ?? '',
    whenToUse: item.whenToUse ?? '',
    tools: item.tools ?? [],
    writeScope: item.writeScope ?? [],
    body: item.body ?? suggested,
  };
  const [form, setForm] = useState(initial);
  const set = (patch: Partial<typeof initial>) => setForm({ ...form, ...patch });
  const scopeError = form.writeScope.every((g) => GLOB.test(g)) ? null : 'Use paths relative to the project root, without “..” or “:”';
  const ready = !scopeError && form.description.trim() && form.whenToUse.trim() && form.body.trim();

  const submit = () => {
    // keep only what changed, so everything else still follows the planner
    const edit: ItemEdit = {};
    if (form.description !== initial.description) edit.description = form.description.trim();
    if (form.whenToUse !== initial.whenToUse) edit.whenToUse = form.whenToUse.trim();
    if (!same(form.tools, initial.tools)) edit.tools = form.tools;
    if (!same(form.writeScope, initial.writeScope)) edit.writeScope = form.writeScope;
    if (form.body !== initial.body) edit.body = form.body === suggested ? undefined : form.body;
    if (Object.keys(edit).length) onSave(edit);
    onClose();
  };

  return (
    <Modal opened onClose={onClose} title={`Edit ${kind === 'commands' ? '/' : ''}${item.name}`} size="xl">
      <Stack>
        <Textarea label="Description" maxLength={300} autosize value={form.description} onChange={(e) => set({ description: e.currentTarget.value })} />
        <TextInput label="When to use" maxLength={300} value={form.whenToUse} onChange={(e) => set({ whenToUse: e.currentTarget.value })} />
        {kind === 'agents' && (
          <>
            <MultiSelect label="Tools" data={[...new Set([...TOOLS, ...form.tools])]} value={form.tools} onChange={(v) => set({ tools: v })} />
            <TagsInput label="Write scope (globs, empty = read-only)" value={form.writeScope} error={scopeError} onChange={(v) => set({ writeScope: v })} />
          </>
        )}
        <Textarea
          label="Instructions"
          description={`Markdown. {{write_scope}} and {{roster}} are filled in for you.${kind === 'agents' ? ' The locked safety and reporting rules are always added below this text.' : ''}`}
          autosize
          minRows={8}
          maxRows={18}
          maxLength={MAX_BODY}
          styles={{ input: { fontFamily: 'monospace', fontSize: 12 } }}
          value={form.body}
          onChange={(e) => set({ body: e.currentTarget.value })}
        />
        {item.origin === 'imported' && <Text size="xs" c="dimmed">This is your own file. Your project is not changed: an edited copy goes to _merge/ in the zip.</Text>}
        {item.origin === 'template' && <Text size="xs" c="dimmed">Once you change the instructions, they no longer update when your team or project answers change.</Text>}
        <Group justify="space-between">
          {item.origin === 'template' ? (
            <Button
              variant="subtle"
              disabled={!item.edited}
              onClick={() => {
                onSave(null);
                onClose();
              }}
            >
              Reset to suggested
            </Button>
          ) : item.origin === 'imported' ? (
            <Button variant="subtle" disabled={!item.edited} onClick={() => { onSave(null); onClose(); }}>Reset to your file</Button>
          ) : <span />}
          <Group>
            <Button variant="default" onClick={onClose}>Cancel</Button>
            <Button disabled={!ready} onClick={submit}>Save</Button>
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}
