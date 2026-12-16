import { Alert, Badge, Card, Grid, Group, NavLink, ScrollArea, SegmentedControl, Stack, Text, Title } from '@mantine/core';
import { useState } from 'react';
import { IssueList } from '../components/IssueList';
import type { OutFile, Preview } from '../types';

function Content({ text }: { text: string }) {
  let locked = false;
  return (
    <pre className="code">
      {text.split('\n').map((line, i) => {
        if (line.includes('<!-- locked:start -->')) locked = true;
        const cls = locked ? 'line-locked' : undefined;
        if (line.includes('<!-- locked:end -->')) locked = false;
        return <span key={i} className={cls}>{cls ? line || ' ' : `${line}\n`}</span>;
      })}
    </pre>
  );
}

function Diff({ file }: { file: OutFile }) {
  if (!file.diff) return <Alert m="sm">{file.diff === '' ? 'Identical to your file.' : 'Your existing file could not be read, so there is no diff.'}</Alert>;
  return (
    <pre className="code">
      {file.diff.split('\n').map((line, i) => (
        <span key={i} className={line.startsWith('+') ? 'line-add' : line.startsWith('-') ? 'line-del' : undefined}>
          {line}
          {line.startsWith('+') || line.startsWith('-') ? '' : '\n'}
        </span>
      ))}
    </pre>
  );
}

export function PreviewStep({ preview }: { preview: Preview | null }) {
  const [path, setPath] = useState<string | null>(null);
  const [view, setView] = useState('new');
  if (!preview) return <Alert>Building the preview…</Alert>;
  const file = preview.files.find((f) => f.path === path) ?? preview.files[0];
  const clashes = (p: string) => preview.conflicts.includes(p);

  return (
    <Stack>
      <Title order={2}>Preview</Title>
      <Text c="dimmed">
        {preview.files.length} files, ~{preview.estimates.total.toLocaleString()} tokens. Highlighted blocks are locked rules and are always included.
      </Text>
      <IssueList issues={preview.issues} />
      {preview.conflicts.length > 0 && (
        <Alert color="orange" title={`${preview.conflicts.length} file(s) already exist in your project`}>
          They go to <code>_merge/</code> in the zip. Nothing of yours is overwritten.
        </Alert>
      )}
      <Grid>
        <Grid.Col span={4}>
          <Card withBorder p={4}>
            <ScrollArea h={560}>
              {preview.files.map((f) => (
                <NavLink
                  key={f.path}
                  label={<Text size="xs" style={{ overflowWrap: 'anywhere' }}>{f.path}</Text>}
                  active={f.path === file?.path}
                  onClick={() => setPath(f.path)}
                  rightSection={clashes(f.path) && <Badge size="xs" color="orange">merge</Badge>}
                />
              ))}
            </ScrollArea>
          </Card>
        </Grid.Col>
        <Grid.Col span={8}>
          {file && (
            <Card withBorder p={0}>
              <Group justify="space-between" p="xs">
                <Group gap="xs">
                  <Badge variant="light">{file.kind}</Badge>
                  <Text size="xs" c="dimmed">{file.tokens} tokens{file.userOwned ? ' · yours after export' : ''}</Text>
                </Group>
                {clashes(file.path) && (
                  <SegmentedControl size="xs" data={[{ value: 'new', label: 'New file' }, { value: 'diff', label: 'Diff with yours' }]} value={view} onChange={setView} />
                )}
              </Group>
              <ScrollArea h={512}>{view === 'diff' && clashes(file.path) ? <Diff file={file} /> : <Content text={file.content} />}</ScrollArea>
            </Card>
          )}
        </Grid.Col>
      </Grid>
    </Stack>
  );
}
