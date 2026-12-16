import { Alert, Badge, Button, Card, Group, SimpleGrid, Stack, Text, TextInput, Title } from '@mantine/core';
import { useState } from 'react';
import { api, ApiError } from '../api';
import { FolderPicker } from '../components/FolderPicker';
import type { ScanData, Spec } from '../types';

export function ProjectStep({ current, onScanned }: { current?: string; onScanned: (scan: ScanData, spec: Spec) => void }) {
  const [path, setPath] = useState(current ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [browsing, setBrowsing] = useState(false);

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
    ['🔍', 'Scan', 'Detects languages, frameworks and commands'],
    ['🧭', 'Map', 'Builds a graph of your codebase'],
    ['📦', 'Export', 'Generates a ready-to-use agent toolkit'],
  ];

  return (
    <Stack maw={760} gap="xl" pt="md">
      <Stack gap="xs">
        <Badge variant="light" size="lg" w="fit-content" tt="none">Step 1 of 8</Badge>
        <Title order={1} className="hero-title">Tailor an AI toolkit to <span className="hero-accent">your project</span></Title>
        <Text c="dimmed" size="lg">Pick a project folder on this machine. Tailorkit only reads it, never writes.</Text>
      </Stack>
      <Card withBorder>
        <form onSubmit={submit}>
          <Stack>
            <Group align="flex-end" wrap="nowrap">
              <TextInput flex={1} size="md" label="Project path" placeholder="/home/you/code/shop-api" value={path} onChange={(e) => setPath(e.currentTarget.value)} />
              <Button size="md" variant="default" onClick={() => setBrowsing(true)}>Browse…</Button>
            </Group>
            <Group>
              <Button size="md" type="submit" loading={busy} disabled={!path.trim()}>Scan project →</Button>
              <Button size="md" variant="light" onClick={() => run(api.example)} disabled={busy}>Try with an example</Button>
              {current && <Text size="sm" c="dimmed">Scanning again discards your answers and edits.</Text>}
            </Group>
          </Stack>
        </form>
      </Card>
      {error && <Alert color="red" title="Scan failed">{error}</Alert>}
      <SimpleGrid cols={{ base: 1, sm: 3 }}>
        {features.map(([icon, title, text]) => (
          <Card key={title} withBorder>
            <div className="feature-icon">{icon}</div>
            <Text fw={600} mt="sm">{title}</Text>
            <Text size="sm" c="dimmed">{text}</Text>
          </Card>
        ))}
      </SimpleGrid>
      {browsing && <FolderPicker start={path.trim()} onClose={() => setBrowsing(false)} onSelect={setPath} />}
    </Stack>
  );
}
