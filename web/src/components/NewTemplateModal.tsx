import { Button, Group, Modal, SegmentedControl, Stack, Text, Textarea, TextInput } from '@mantine/core';
import { useState } from 'react';
import { ApiError, templatesApi } from '../api';
import type { Kind } from '../types';
import { OUTLINE } from './templates';

const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** A single agent, skill or command written from scratch and kept for any project. */
export function NewTemplateModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [kind, setKind] = useState<Kind>('agents');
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

  return (
    <Modal opened onClose={onClose} title="New template" size="lg">
      <Stack>
        <SegmentedControl
          data={[{ value: 'agents', label: 'Agent' }, { value: 'skills', label: 'Skill' }, { value: 'commands', label: 'Command' }]}
          value={kind}
          onChange={(v) => {
            if (body === OUTLINE[kind]) setBody(OUTLINE[v as Kind]); // an untouched outline follows the kind
            setKind(v as Kind);
          }}
        />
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
