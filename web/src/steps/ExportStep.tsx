import { Alert, Button, Group, Stack, Text, Title } from '@mantine/core';
import { useState } from 'react';
import { api, ApiError } from '../api';
import { IssueList } from '../components/IssueList';
import type { Toolkit } from '../useToolkit';

// survives leaving and re-entering the step, so an outdated download can be reported
let lastExport: { spec: string; name: string; project: string } | null = null;

export function ExportStep({ toolkit }: { toolkit: Toolkit }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [, setExported] = useState(0);
  const { preview, spec, loading } = toolkit;
  const current = JSON.stringify(spec);

  const download = async () => {
    if (!spec) return;
    setBusy(true);
    setError(null);
    try {
      lastExport = { spec: current, name: await api.export(spec), project: spec.project.path };
      setExported((n) => n + 1);
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack maw={720}>
      <Title order={2}>Export zip</Title>
      {preview && (
        <Text>
          {preview.files.filter((f) => f.shipped).length} files for {spec?.targets.join(', ')}
          {preview.conflicts.length > 0 && `, ${preview.conflicts.length} to merge by hand`}.
        </Text>
      )}
      {preview && <IssueList issues={preview.issues} />}
      {preview?.warnings.map((w) => <Alert key={w} color="yellow">{w}</Alert>)}
      {preview?.blocked && <Alert color="red">Fix the errors above before exporting.</Alert>}
      <Group>
        <Button size="md" onClick={download} loading={busy} disabled={!preview || preview.blocked || loading}>Download zip</Button>
      </Group>
      {error && (
        <>
          <Alert color="red">{error.message}</Alert>
          <IssueList issues={error.issues} />
        </>
      )}
      {lastExport && !loading && lastExport.project === spec?.project.path && (lastExport.spec === current ? (
        <Alert color="teal" title="Downloaded">
          {lastExport.name}. Unzip it at the root of your project, then read .claude/README-INSTALL.md.
        </Alert>
      ) : (
        <Alert color="orange">The toolkit changed since your last download ({lastExport.name}). Export again.</Alert>
      ))}
    </Stack>
  );
}
