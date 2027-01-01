import { Alert, Badge, Button, Card, Code, Group, Modal, ScrollArea, Select, Stack, Text, TextInput, Title } from '@mantine/core';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, versionsApi } from '../api';
import { IssueList } from '../components/IssueList';
import type { Version, VersionDetail } from '../types';

const REASONS = { manual: 'Saved by you', export: 'Exported', 'before-reset': 'Before discarding', 'before-open': 'Before opening another' };

interface Props {
  id: string;
  disabled: boolean; // the toolkit is still being worked out
  onSave: (note: string) => Promise<Version & { created: boolean }>;
  onOpen: (number: number) => Promise<void>;
}

export function VersionsView({ id, disabled, onSave, onOpen }: Props) {
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [shown, setShown] = useState<{ number: number; detail: VersionDetail; path: string } | null>(null);

  const load = useCallback(async () => setVersions((await versionsApi.list(id)).versions), [id]);

  /** Runs a server call and shows its error on the page. */
  const attempt = useCallback(async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await work();
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { void attempt(load); }, [attempt, load]);

  const save = () => attempt(async () => {
    const version = await onSave(note);
    setMessage(version.created ? `Saved as version ${version.number}.` : `Nothing changed: this work is already version ${version.number}.`);
    setNote('');
    await load();
  });

  const view = (number: number) => attempt(async () => {
    const detail = await versionsApi.show(id, number);
    setShown({ number, detail, path: detail.files[0]?.path ?? '' });
  });

  const remove = (number: number) => {
    if (window.confirm(`Delete version ${number}? This cannot be undone.`)) {
      void attempt(async () => {
        await versionsApi.remove(id, number);
        await load();
      });
    }
  };

  return (
    <Stack>
      <Title order={2}>Versions</Title>
      <Text c="dimmed">A version keeps your work and the files it produced. It never changes; export it at any time.</Text>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <Group align="flex-end">
          <TextInput style={{ flex: '1 1 260px' }} label="Note (optional)" maxLength={200} value={note} onChange={(e) => setNote(e.currentTarget.value)} />
          <Button type="submit" loading={busy} disabled={disabled}>Save version</Button>
        </Group>
      </form>
      {message && <Alert color="teal">{message}</Alert>}
      {error && (
        <>
          <Alert color="red">{error.message}</Alert>
          <IssueList issues={error.issues} />
        </>
      )}
      {versions?.length === 0 && <Text c="dimmed">No versions yet. Exporting the draft also saves one.</Text>}
      {versions?.map((v) => (
        <Card key={v.number} withBorder padding="sm">
          <Group justify="space-between">
            <div>
              <Group gap="xs">
                <Text fw={600}>Version {v.number}</Text>
                <Badge variant="default" tt="none">{REASONS[v.reason]}</Badge>
                {!v.exportable && <Badge variant="light" color="red" tt="none">Had errors</Badge>}
              </Group>
              {v.note && <Text size="sm">{v.note}</Text>}
              <Text size="xs" c="dimmed">{new Date(v.createdAt).toLocaleString()}</Text>
            </div>
            <Group gap={4}>
              <Button size="xs" variant="default" onClick={() => view(v.number)}>View files</Button>
              <Button size="xs" variant="default" disabled={!v.exportable} onClick={() => attempt(async () => setMessage(`Downloaded ${await versionsApi.export(id, v.number)}.`))}>Export zip</Button>
              <Button size="xs" variant="default" disabled={disabled || busy} onClick={() => onOpen(v.number)}>Open as draft</Button>
              <Button size="xs" variant="subtle" color="red" onClick={() => remove(v.number)}>Delete</Button>
            </Group>
          </Group>
        </Card>
      ))}
      <Modal opened={!!shown} onClose={() => setShown(null)} size="xl" title={`Version ${shown?.number}: what an export gives now`}>
        {shown && (
          <Stack>
            {shown.detail.conflicts.length > 0 && <Alert color="yellow">To merge by hand: {shown.detail.conflicts.join(', ')}</Alert>}
            <IssueList issues={shown.detail.issues} />
            <Select
              label="File"
              searchable
              allowDeselect={false}
              data={shown.detail.files.map((f) => f.path)}
              value={shown.path}
              onChange={(path) => path && setShown({ ...shown, path })}
            />
            <ScrollArea.Autosize mah={420}>
              <Code block>{shown.detail.files.find((f) => f.path === shown.path)?.content}</Code>
            </ScrollArea.Autosize>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}
