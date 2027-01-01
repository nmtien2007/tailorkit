import { Button, Group, Modal, SegmentedControl, Stack, Text, Textarea, TextInput } from '@mantine/core';
import { useState } from 'react';
import { ApiError, templatesApi } from '../api';
import type { Hook, Kind, McpServer } from '../types';
import { HookModal, ServerModal } from './Extensions';
import { OUTLINE } from './templates';

const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** An agent, skill, command, hook or MCP server written from scratch and kept for any project. */
export function NewTemplateModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [type, setType] = useState<Kind | 'hook' | 'mcp'>('agents');
  const kind: Kind = type === 'hook' || type === 'mcp' ? 'agents' : type;
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [body, setBody] = useState(OUTLINE.agents);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = NAME.test(name) && description.trim() && body.trim();

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await templatesApi.save('item', name, [{
        kind,
        item: { name, origin: 'custom', status: 'active', description: description.trim(), whenToUse: description.trim(), body },
      }]);
      onSaved();
    } catch (e) {
      setError((e as ApiError).message);
      setBusy(false);
    }
  };

  const types = (
    <SegmentedControl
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

  // hooks and servers have the same forms as in a project
  const keep = async (as: 'hook' | 'mcp', value: Hook | McpServer) => {
    await templatesApi.save(as, value.name, [value]);
    onSaved();
  };
  const form = { value: null, taken: [], onClose, title: 'New template', header: types, saveLabel: 'Save template' };
  if (type === 'hook') return <HookModal {...form} onSave={(v) => keep('hook', v)} />;
  if (type === 'mcp') return <ServerModal {...form} onSave={(v) => keep('mcp', v)} />;

  return (
    <Modal opened onClose={onClose} title="New template" size="lg">
      <Stack>
        {types}
        <TextInput data-autofocus label="Name" placeholder="payment-guard" description="Lowercase letters, digits and “-”" value={name}
          error={name && !NAME.test(name) ? 'Lowercase letters, digits and “-” only' : null} onChange={(e) => setName(e.currentTarget.value)} />
        <Textarea label="Description" maxLength={300} autosize minRows={2} value={description} onChange={(e) => setDescription(e.currentTarget.value)} />
        <Textarea label="Instructions" maxLength={20000} autosize minRows={8} maxRows={16} value={body} onChange={(e) => setBody(e.currentTarget.value)} />
        {error && <Text c="red" size="sm">{error}</Text>}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>Cancel</Button>
          <Button disabled={!ready} loading={busy} onClick={() => void save()}>Save template</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
