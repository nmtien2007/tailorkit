import { Alert, Text } from '@mantine/core';
import type { Issue } from '../types';

/** Validation findings, errors first. Each one says what to do about it. */
export function IssueList({ issues }: { issues: Issue[] }) {
  const sorted = [...issues].sort((a, b) => Number(b.level === 'error') - Number(a.level === 'error'));
  return (
    <>
      {sorted.map((i, n) => (
        <Alert key={n} color={i.level === 'error' ? 'red' : 'yellow'} title={`${i.code}${i.path ? ` · ${i.path}` : ''}`}>
          {i.message}
          {i.fix && <Text size="xs" c="dimmed" mt={4}>Fix: {i.fix}</Text>}
        </Alert>
      ))}
    </>
  );
}
