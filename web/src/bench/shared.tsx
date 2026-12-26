import { Group, Paper, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import type { ReactNode } from 'react';
import { FolderIcon } from '../components/icons';

export function Heading({ path }: { path?: string }) {
  return (
    <Stack gap={8} align="flex-start">
      <Title order={2}>Benchmark</Title>
      <Text c="dimmed">Run your own questions on Claude native and with your toolkit, then compare.</Text>
      {path && (
        <div className="bm-project">
          <FolderIcon />
          <span>Project: {path}</span>
        </div>
      )}
    </Stack>
  );
}

export const Panel = ({ children }: { children: ReactNode }) => <Paper withBorder radius="lg" className="bm-panel">{children}</Paper>;

export function EmptyState({ icon, title, text, children }: { icon: ReactNode; title: string; text: string; children?: ReactNode }) {
  return (
    <Stack align="center" gap="sm" className="bm-empty">
      <ThemeIcon variant="light" size={80} radius={80}>{icon}</ThemeIcon>
      <Title order={4}>{title}</Title>
      <Text c="dimmed" ta="center" maw={460}>{text}</Text>
      {children && <Group justify="center" mt="sm">{children}</Group>}
    </Stack>
  );
}
