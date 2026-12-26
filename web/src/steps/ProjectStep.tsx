import { Alert, Badge, Button, Card, Group, SimpleGrid, Stack, Text, TextInput, Title } from '@mantine/core';
import { useState } from 'react';
import { api, ApiError } from '../api';
import { FolderBrowser } from '../components/FolderBrowser';
import { BoxIcon, CompassIcon, FolderIcon, SearchIcon } from '../components/icons';
import type { ScanData, Spec } from '../types';

export function ProjectStep({ current, onScanned }: { current?: string; onScanned: (scan: ScanData, spec: Spec) => void }) {
  const [path, setPath] = useState(current ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(true);

  const run = async (scan: () => Promise<{ scan: ScanData; spec: Spec }>) => {
    setBusy(true);
    setError(null);
    try {
      const res = await scan();
      onScanned(res.scan, res.spec);
    } catch (err) {
      setError((err as ApiError).message);
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    return run(() => api.scan(path.trim()));
  };

  const features = [
    { icon: <SearchIcon size={22} />, color: 'brand', title: 'Scan', text: 'Detects languages, frameworks and commands' },
    { icon: <CompassIcon size={22} />, color: 'blue', title: 'Map', text: 'Builds a graph of your codebase' },
    { icon: <BoxIcon size={22} />, color: 'teal', title: 'Export', text: 'Generates a ready-to-use agent toolkit' },
  ];

  return (
    <Stack maw={860} w="100%" mx="auto" gap="xl" pt="xl">
      <Stack gap="xs" align="center" ta="center">
        <Badge variant="light" size="lg" radius="xl" tt="none">Step 1 of 8</Badge>
        <Title order={1} className="hero-title">Tailor an AI toolkit to <span className="hero-accent">your project</span></Title>
        <Text c="dimmed" size="lg">Pick a project folder on this machine. Tailorkit only reads it, never writes.</Text>
      </Stack>
      <Card withBorder>
        <Stack>
          <form onSubmit={submit}>
            <Group align="flex-end" gap="sm">
              <TextInput style={{ flex: '1 1 260px' }} size="md" label="Project path" placeholder="/home/you/code/shop-api" leftSection={<FolderIcon />} value={path} onChange={(e) => setPath(e.currentTarget.value)} />
              <Button size="md" variant="default" aria-expanded={browsing} onClick={() => setBrowsing(!browsing)}>Browse…</Button>
              <Button size="md" type="submit" loading={busy} disabled={!path.trim()}>Scan project →</Button>
              <Button size="md" variant="default" c="var(--mantine-color-brand-light-color)" onClick={() => run(api.example)} disabled={busy}>Try with an example</Button>
            </Group>
          </form>
          {current && <Text size="sm" c="dimmed">Scanning again discards your answers and edits.</Text>}
          {browsing && <FolderBrowser start={path.trim()} onPick={setPath} onDone={() => setBrowsing(false)} />}
        </Stack>
      </Card>
      {error && <Alert color="red" title="Scan failed">{error}</Alert>}
      <SimpleGrid cols={{ base: 1, sm: 3 }}>
        {features.map((f) => (
          <Card key={f.title} withBorder>
            <div className="feature-icon" style={{ color: `var(--mantine-color-${f.color}-5)`, background: `var(--mantine-color-${f.color}-light)` }}>{f.icon}</div>
            <Text fw={600} mt="md">{f.title}</Text>
            <Text size="sm" c="dimmed">{f.text}</Text>
          </Card>
        ))}
      </SimpleGrid>
    </Stack>
  );
}
