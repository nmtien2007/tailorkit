import { Alert, Button, Card, Group, Stack, TextInput } from '@mantine/core';
import { useState } from 'react';
import { ApiError, projectsApi } from '../api';
import { FolderBrowser } from '../components/FolderBrowser';
import { FolderIcon } from '../components/icons';

export function AddProject({ onAdded, browse }: { onAdded: (id: string) => void; browse: boolean }) {
  const [path, setPath] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(browse);

  const add = async (source: { path: string } | { example: true }) => {
    setBusy(true);
    setError(null);
    try {
      onAdded((await projectsApi.add(source)).id);
    } catch (e) {
      setError((e as ApiError).message);
      setBusy(false);
    }
  };

  return (
    <>
      <Card withBorder>
        <Stack>
          <form onSubmit={(e) => { e.preventDefault(); void add({ path: path.trim() }); }}>
            <Group align="flex-end" gap="sm">
              <TextInput style={{ flex: '1 1 260px' }} size="md" label="Project path" placeholder="/home/you/code/shop-api" leftSection={<FolderIcon />} value={path} onChange={(e) => setPath(e.currentTarget.value)} />
              <Button size="md" variant="default" aria-expanded={browsing} onClick={() => setBrowsing(!browsing)}>Browse…</Button>
              <Button size="md" type="submit" loading={busy} disabled={!path.trim()}>Scan project →</Button>
              <Button size="md" variant="default" c="var(--mantine-color-brand-light-color)" onClick={() => add({ example: true })} disabled={busy}>Try with an example</Button>
            </Group>
          </form>
          {browsing && <FolderBrowser start={path.trim()} onPick={setPath} onDone={() => setBrowsing(false)} />}
        </Stack>
      </Card>
      {error && <Alert color="red" title="Scan failed">{error}</Alert>}
    </>
  );
}
