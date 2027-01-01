import { Alert, Button, Group, Loader, Text } from '@mantine/core';
import { useCallback, useEffect, useState } from 'react';
import { ApiError, projectsApi } from '../api';
import type { View } from '../route';
import type { ProjectData } from '../types';
import { savesSettled } from './useAutosave';
import { Workspace } from './Workspace';
import { Shell } from '../Shell';

interface Props {
  id: string;
  view: View | null;
  go: (hash: string, replace?: boolean) => void;
}

/** Reads the kept project; the workspace is made anew each time it is read again. */
export function ProjectPage({ id, view, go }: Props) {
  const [loaded, setLoaded] = useState<{ data: ProjectData; n: number; notice: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const show = useCallback((data: ProjectData, notice: string | null = null) => setLoaded((old) => ({ data, notice, n: (old?.n ?? 0) + 1 })), []);
  const reload = useCallback(async () => {
    setError(null);
    try {
      await savesSettled();
      show(await projectsApi.open(id));
    } catch (e) {
      setError((e as ApiError).message);
    }
  }, [id, show]);

  useEffect(() => { void reload(); }, [reload]);

  if (!loaded) {
    return (
      <Shell>
        {error ? (
          <Alert color="red" title="The project could not be opened">
            <Group justify="space-between">
              <Text size="sm">{error}</Text>
              <Button size="xs" variant="default" onClick={() => go('#/')}>Back to projects</Button>
            </Group>
          </Alert>
        ) : <Group justify="center" pt="xl"><Loader /></Group>}
      </Shell>
    );
  }
  return <Workspace key={loaded.n} project={loaded.data} notice={loaded.notice} view={view} go={go} onData={show} onReload={reload} />;
}
