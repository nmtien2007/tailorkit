import { Button, Text, Textarea } from '@mantine/core';
import { useState } from 'react';
import type { ItemEdit, Kind, PlanItem } from '../types';
import { CoreRulesSwitch } from './CoreRulesSwitch';
import { ItemFormModal } from './ItemFormModal';
import { PermissionFields, scopeError } from './PermissionFields';
import { ModelSelect } from './ModelSelect';
import { templatesFor, useSavedTemplates } from './templates';

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

interface Props {
  kind: Kind;
  item: PlanItem;
  suggested: string;
  path: string;
  bodies: Record<string, string>;
  onClose: () => void;
  onSave: (edit: ItemEdit | null) => void;
}

/** Mounted only while open, so the form always starts from the current item. */
export function EditItemModal({ kind, item, suggested, path, bodies, onClose, onSave }: Props) {
  const initial = {
    description: item.description ?? '',
    whenToUse: item.whenToUse ?? '',
    tools: item.tools ?? [],
    writeScope: item.writeScope ?? [],
    body: item.body ?? suggested,
    coreRules: item.coreRules !== false,
    model: item.model ?? ('' as const),
  };
  const [form, setForm] = useState(initial);
  const saved = useSavedTemplates(kind, true);
  const set = (patch: Partial<typeof initial>) => setForm({ ...form, ...patch });
  const missing = !form.description.trim() ? 'Description is required'
    : !form.whenToUse.trim() ? '“When to use” is required'
    : !form.body.trim() ? 'Instructions are required'
    : scopeError(form.writeScope) ? 'Check the write scope'
    : null;
  const dirty = !same(form, initial);

  const submit = () => {
    // keep only what changed, so everything else still follows the planner
    const edit: ItemEdit = {};
    if (form.description !== initial.description) edit.description = form.description.trim();
    if (form.whenToUse !== initial.whenToUse) edit.whenToUse = form.whenToUse.trim();
    if (!same(form.tools, initial.tools)) edit.tools = form.tools;
    if (!same(form.writeScope, initial.writeScope)) edit.writeScope = form.writeScope;
    if (form.body !== initial.body) edit.body = form.body === suggested ? undefined : form.body;
    if (form.coreRules !== initial.coreRules) edit.coreRules = form.coreRules ? undefined : false;
    if (form.model !== initial.model) edit.model = form.model || undefined;
    if (Object.keys(edit).length) onSave(edit);
    onClose();
  };

  return (
    <ItemFormModal
      opened
      onClose={onClose}
      kind={kind}
      title={`Edit ${kind === 'commands' ? '/' : ''}${item.name}`}
      subtitle="Change what it does and how it is instructed"
      path={path}
      dirty={dirty}
      body={form.body}
      onBody={(body) => set({ body })}
      templates={[...(item.origin === 'template' ? [{ label: 'Suggested text', body: suggested }] : []), ...saved, ...templatesFor(kind, bodies)]}
      status={{ ready: !missing, text: missing ?? (dirty ? 'Ready to save' : 'No changes yet') }}
      note={
        <>
          {kind === 'agents' && item.origin === 'template' && <Text size="xs" c="dimmed">The locked safety and reporting rules are always added below this text.</Text>}
          {item.origin === 'imported' && <Text size="xs" c="dimmed">This is your own file. Your project is not changed: an edited copy goes to _merge/ in the zip.</Text>}
          {item.origin === 'template' && <Text size="xs" c="dimmed">Once you change the instructions, they no longer update when your team or project answers change.</Text>}
        </>
      }
      fields={
        <>
          <Textarea label="Description" maxLength={300} autosize minRows={2} value={form.description} onChange={(e) => set({ description: e.currentTarget.value })} />
          <Textarea label="When to use" maxLength={300} autosize minRows={2} value={form.whenToUse} onChange={(e) => set({ whenToUse: e.currentTarget.value })} />
          {kind === 'agents' && (
            <>
              <PermissionFields tools={form.tools} writeScope={form.writeScope} onChange={set} />
              {item.origin === 'custom' && (
                <>
                  <ModelSelect value={form.model} onChange={(model) => set({ model })} />
                  <CoreRulesSwitch checked={form.coreRules} onChange={(on) => set({ coreRules: on })} />
                </>
              )}
            </>
          )}
        </>
      }
      actions={
        <>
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
          ) : null}
          <Button variant="default" onClick={onClose}>Cancel</Button>
          <Button variant="gradient" gradient={{ from: 'brand.6', to: 'violet.7' }} disabled={!!missing} onClick={submit}>Save</Button>
        </>
      }
    />
  );
}
