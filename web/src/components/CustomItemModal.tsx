import { Button, MultiSelect, SegmentedControl, TextInput, Textarea } from '@mantine/core';
import { useState } from 'react';
import { CoreRulesSwitch } from './CoreRulesSwitch';
import { SparklesIcon } from './icons';
import { itemPath, ItemFormModal, KIND_ICON } from './ItemFormModal';
import { PermissionFields, scopeError } from './PermissionFields';
import { ModelSelect } from './ModelSelect';
import { templatesFor, useSavedTemplates } from './templates';
import { useSettings } from '../settings';
import type { Kind, PlanItem } from '../types';

const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const empty = { name: '', description: '', whenToUse: '', tools: ['Read', 'Grep', 'Glob'], writeScope: [] as string[], uses: [] as string[], body: '', coreRules: true, model: '' as PlanItem['model'] };
const LABEL = { agents: 'Agent', skills: 'Skill', commands: 'Command' };

interface Props {
  opened: boolean;
  onClose: () => void;
  taken: string[];
  targets: string[];
  /** Agents and skills switched on now: what a new agent or command can be linked to. */
  usable: { agents: string[]; skills: string[] };
  bodies: Record<string, string>;
  onAdd: (kind: Kind, item: PlanItem) => void;
}

export function CustomItemModal({ opened, onClose, taken, targets, usable, bodies, onAdd }: Props) {
  const [kind, setKind] = useState<Kind>('agents');
  const settings = useSettings();
  const start = { ...empty, coreRules: settings.coreRules, model: settings.agentModel as PlanItem['model'] };
  const [form, setForm] = useState(start);
  const saved = useSavedTemplates(kind, opened);
  const set = (patch: Partial<typeof empty>) => setForm({ ...form, ...patch });
  const nameError = !form.name ? null : !NAME.test(form.name) ? 'Lowercase letters, digits and “-” only' : taken.includes(form.name) ? 'This name is already used' : null;
  const missing = !form.name ? 'Name is required'
    : nameError ? 'Check the name'
    : !form.description.trim() ? 'Description is required'
    : !form.whenToUse.trim() ? '“When to use” is required'
    : scopeError(form.writeScope) ? 'Check the write scope'
    : null;

  // one that was picked may have been switched off or deleted since
  const uses = form.uses.filter((ref) => usable.agents.some((n) => ref === `agent:${n}`) || usable.skills.some((n) => ref === `skill:${n}`));

  const submit = () => {
    onAdd(kind, {
      name: form.name,
      origin: 'custom',
      status: 'active',
      description: form.description.trim(),
      whenToUse: form.whenToUse.trim(),
      ...(form.body.trim() && { body: form.body }),
      ...(kind !== 'skills' && uses.length > 0 && { uses }),
      ...(kind === 'agents' && { tools: form.tools, writeScope: form.writeScope, ...(!form.coreRules && { coreRules: false }), ...(form.model && { model: form.model }) }),
      ...(kind === 'commands' && { manualOnly: true }),
    });
    setForm(start);
    onClose();
  };

  return (
    <ItemFormModal
      opened={opened}
      onClose={onClose}
      kind={kind}
      title="Add Custom Item"
      subtitle="Create a reusable Agent, Skill, or Command for your workspace"
      path={itemPath(targets, kind, form.name || '<name>')}
      dirty={JSON.stringify(form) !== JSON.stringify(start)}
      body={form.body}
      onBody={(body) => set({ body })}
      templates={[...saved, ...templatesFor(kind, bodies)]}
      bodyPlaceholder="Write or paste the instructions. Leave empty to start from the description and “When to use”."
      status={{ ready: !missing, text: missing ?? 'Ready to create' }}
      fields={
        <>
          <SegmentedControl
            style={{ flex: 'none' }}
            data={(['agents', 'skills', 'commands'] as const).map((value) => {
              const Icon = KIND_ICON[value];
              return { value, label: <span className="if-kind"><Icon /> {LABEL[value]}</span> };
            })}
            value={kind}
            onChange={(v) => setKind(v as Kind)}
          />
          <TextInput data-autofocus label="Name" placeholder="payment-guard" value={form.name} error={nameError} onChange={(e) => set({ name: e.currentTarget.value })} />
          <Textarea label="Description" placeholder="What it does, in a sentence or two." maxLength={300} autosize minRows={2} value={form.description} onChange={(e) => set({ description: e.currentTarget.value })} />
          <Textarea label="When to use" placeholder="The situation that should call for it." maxLength={300} autosize minRows={2} value={form.whenToUse} onChange={(e) => set({ whenToUse: e.currentTarget.value })} />
          {kind !== 'skills' && (
            <MultiSelect
              label="Uses (optional)"
              description="Agents and skills it calls, in the order you pick them. Shown as arrows in the flow."
              placeholder="+ Add"
              data={[
                { group: 'Agents', items: usable.agents.map((n) => ({ value: `agent:${n}`, label: n })) },
                { group: 'Skills', items: usable.skills.map((n) => ({ value: `skill:${n}`, label: n })) },
              ]}
              value={uses}
              onChange={(v) => set({ uses: v })}
            />
          )}
          {kind === 'agents' && (
            <>
              <PermissionFields tools={form.tools} writeScope={form.writeScope} onChange={set} />
              <ModelSelect value={form.model} onChange={(model) => set({ model })} />
              <CoreRulesSwitch checked={form.coreRules} onChange={(on) => set({ coreRules: on })} />
            </>
          )}
        </>
      }
      actions={
        <>
          <Button variant="default" onClick={onClose}>Cancel</Button>
          <Button variant="gradient" gradient={{ from: 'brand.6', to: 'violet.7' }} leftSection={<SparklesIcon />} disabled={!!missing} onClick={submit}>
            Create {LABEL[kind]}
          </Button>
        </>
      }
    />
  );
}
