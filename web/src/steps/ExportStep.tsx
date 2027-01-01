import { Alert, Button, Group, Select, Stack, Text, Title } from '@mantine/core';
import { useEffect, useState } from 'react';
import { ApiError, versionsApi } from '../api';
import { IssueList } from '../components/IssueList';
import type { Version } from '../types';
import type { Toolkit } from '../useToolkit';

// survives leaving and re-entering the step, so an outdated download can be reported
let lastExport: { spec: string; name: string; project: string; version: number } | null = null;

const DRAFT = 'draft';

interface Props {
  projectId: string;
  toolkit: Toolkit;
  onSaveVersion: () => Promise<Version>;
}

export function ExportStep({ projectId, toolkit, onSaveVersion }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [versions, setVersions] = useState<Version[]>([]);
  const [source, setSource] = useState(DRAFT);
  const [downloaded, setDownloaded] = useState<string | null>(null); // an earlier version just downloaded
  const [, setExported] = useState(0);
  const { preview, spec, loading } = toolkit;
  const current = JSON.stringify(spec);
  const draft = source === DRAFT;

  useEffect(() => {
    versionsApi.list(projectId).then((r) => setVersions(r.versions)).catch((e) => setError(e as ApiError));
  }, [projectId]);

  const download = async () => {
    setBusy(true);
    setError(null);
    setDownloaded(null);
    try {
      if (!draft) setDownloaded(await versionsApi.export(projectId, Number(source)));
      else if (spec) {
        // what is downloaded from the draft is kept, so that it can be downloaded again
        const { number } = await onSaveVersion();
        lastExport = { spec: current, name: await versionsApi.export(projectId, number), project: projectId, version: number };
        setVersions((await versionsApi.list(projectId)).versions);
        setExported((n) => n + 1);
      }
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack maw={720}>
      <Title order={2}>Export zip</Title>
      <Select
        label="What to export"
        allowDeselect={false}
        value={source}
        onChange={(v) => { setSource(v ?? DRAFT); setError(null); setDownloaded(null); }}
        data={[
          { value: DRAFT, label: 'Current draft (saved as a version)' },
          ...versions.map((v) => ({
            value: String(v.number),
            label: `Version ${v.number}${v.note ? `: ${v.note}` : ''} (${new Date(v.createdAt).toLocaleString()})`,
            disabled: !v.exportable,
          })),
        ]}
      />
      {draft && preview && (
        <Text>
          {preview.files.filter((f) => f.shipped).length} files for {spec?.targets.join(', ')}
          {preview.conflicts.length > 0 && `, ${preview.conflicts.length} to merge by hand`}.
        </Text>
      )}
      {draft && preview && <IssueList issues={preview.issues} />}
      {draft && preview?.warnings.map((w) => <Alert key={w} color="yellow">{w}</Alert>)}
      {draft && preview?.blocked && <Alert color="red">Fix the errors above before exporting.</Alert>}
      <Group>
        <Button size="md" onClick={download} loading={busy} disabled={draft && (!preview || preview.blocked || loading)}>Download zip</Button>
      </Group>
      {error && (
        <>
          <Alert color="red">{error.message}</Alert>
          <IssueList issues={error.issues} />
        </>
      )}
      {downloaded && (
        <Alert color="teal" title="Downloaded">
          {downloaded}. Unzip it at the root of your project, then read .claude/README-INSTALL.md.
        </Alert>
      )}
      {draft && lastExport && !loading && lastExport.project === projectId && (lastExport.spec === current ? (
        <Alert color="teal" title="Downloaded">
          {lastExport.name}, kept as version {lastExport.version}. Unzip it at the root of your project, then read .claude/README-INSTALL.md.
        </Alert>
      ) : (
        <Alert color="orange">The toolkit changed since your last download ({lastExport.name}). Export again.</Alert>
      ))}
    </Stack>
  );
}
