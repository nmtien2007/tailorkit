import { Button, SegmentedControl, Text, Textarea, TextInput } from '@mantine/core';
import { useState } from 'react';
import { ApiError, templatesApi } from '../api';
import type { Hook, Kind, McpServer } from '../types';
import { HookModal, ServerModal } from './Extensions';
import { SparklesIcon } from './icons';
import { itemPath, ItemFormModal } from './ItemFormModal';
import { OUTLINE, templatesFor, useSavedTemplates } from './templates';

const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const LABEL = { agents: 'Agent', skills: 'Skill', commands: 'Command' };

/** An agent, skill, command, hook or MCP server written from scratch and kept for any project. */
export function NewTemplateModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [type, setType] = useState<Kind | 'hook' | 'mcp'>('agents');
  const kind: Kind = type === 'hook' || type === 'mcp' ? 'agents' : type;
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [whenToUse, setWhenToUse] = useState('');
  const [body, setBody] = useState(OUTLINE.agents);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const saved = useSavedTemplates(kind, true);
  const nameError = name && !NAME.test(name) ? 'Lowercase letters, digits and “-” only' : null;
  const missing = !name ? 'Name is required'
    : nameError ? 'Check the name'
    : !description.trim() ? 'Description is required'
    : !whenToUse.trim() ? '“When to use” is required'
    : !body.trim() ? 'Instructions are required'
    : null;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await templatesApi.save('item', name, [{
        kind,
        item: { name, origin: 'custom', status: 'active', description: description.trim(), whenToUse: whenToUse.trim(), body },
      }]);
      onSaved();
    } catch (e) {
      setError((e as ApiError).message);
      setBusy(false);
    }
  };

  const types = (
    <SegmentedControl
      size="xs"
      style={{ flex: 'none' }}
      data={[{ value: 'agents', label: 'Agent' }, { value: 'skills', label: 'Skill' }, { value: 'commands', label: 'Command' },
        { value: 'hook', label: 'Hook' }, { value: 'mcp', label: 'MCP server' }]}
      value={type}
      onChange={(v) => {
        const next = v as typeof type;
        if (next !== 'hook' && next !== 'mcp' && body === OUTLINE[kind]) setBody(OUTLINE[next]); // an untouched outline follows the kind
        setType(next);
      }}
    />
  );

  // hooks and servers have the same forms as in a project, in the same frame as the other kinds
  const keep = async (as: 'hook' | 'mcp', value: Hook | McpServer) => {
    await templatesApi.save(as, value.name, [value]);
    onSaved();
  };
  const form = { value: null, taken: [], onClose, targets: ['claude-code', 'hermes'], title: 'New template', subtitle: 'Kept for any project', header: types, saveLabel: 'Save template' };
  if (type === 'hook') return <HookModal {...form} onSave={(v) => keep('hook', v)} />;
  if (type === 'mcp') return <ServerModal {...form} onSave={(v) => keep('mcp', v)} />;

  return (
    <ItemFormModal
      opened
      onClose={onClose}
      kind={kind}
      title="New template"
      subtitle="Kept for any project"
      path={`${itemPath(['claude-code'], kind, name || '<name>')} · ${itemPath(['hermes'], kind, name || '<name>')}`}
      dirty={!!(name || description || whenToUse) || body !== OUTLINE[kind]}
      body={body}
      onBody={setBody}
      templates={[...saved, ...templatesFor(kind, {})]}
      status={{ ready: !missing, text: missing ?? 'Ready to save' }}
      note={error && <Text c="red" size="sm">{error}</Text>}
      fields={
        <>
          {types}
          <TextInput data-autofocus label="Name" placeholder="payment-guard" value={name} error={nameError} onChange={(e) => setName(e.currentTarget.value)} />
          <Textarea label="Description" placeholder="What it does, in a sentence or two." maxLength={300} autosize minRows={2} value={description} onChange={(e) => setDescription(e.currentTarget.value)} />
          <Textarea label="When to use" placeholder="The situation that should call for it." maxLength={300} autosize minRows={2} value={whenToUse} onChange={(e) => setWhenToUse(e.currentTarget.value)} />
        </>
      }
      actions={
        <>
          <Button variant="default" onClick={onClose}>Cancel</Button>
          <Button variant="gradient" gradient={{ from: 'brand.6', to: 'violet.7' }} leftSection={<SparklesIcon />} disabled={!!missing} loading={busy} onClick={() => void save()}>
            Save {LABEL[kind].toLowerCase()} template
          </Button>
        </>
      }
    />
  );
}
