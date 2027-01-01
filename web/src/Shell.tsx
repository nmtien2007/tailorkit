import { ActionIcon, AppShell, Group, Title, useComputedColorScheme, useMantineColorScheme } from '@mantine/core';
import type { ReactNode } from 'react';

interface Props {
  children: ReactNode;
  badge?: ReactNode; // next to the name
  tabs?: ReactNode;
  actions?: ReactNode;
  primary?: ReactNode; // the main button, at the far right
}

/** The header every screen shares. The name leads back to the project list. */
export function Shell({ children, badge, tabs, actions, primary }: Props) {
  const { setColorScheme } = useMantineColorScheme();
  const scheme = useComputedColorScheme('light');

  return (
    <AppShell header={{ height: { base: 100, md: 60 } }} padding="lg">
      <AppShell.Header>
        <div className="app-header">
          <Group gap="sm" wrap="nowrap" className="header-start">
            <a className="brand-link" href="#/" title="All projects">
              <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
                <defs>
                  <linearGradient id="tk-mark" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#5b7cfa" />
                    <stop offset="1" stopColor="#7c3aed" />
                  </linearGradient>
                </defs>
                <path fill="url(#tk-mark)" d="M2 4h28l-6 7h-5v17l-7-5V11H8z" />
              </svg>
              <Title order={4}>Tailorkit</Title>
            </a>
            {badge}
          </Group>
          <nav className="header-tabs" aria-label="Sections">{tabs}</nav>
          <Group gap="sm" wrap="nowrap" className="header-end">
            {actions}
            <ActionIcon variant="default" radius="xl" size="lg" aria-label="Toggle color scheme" onClick={() => setColorScheme(scheme === 'dark' ? 'light' : 'dark')}>
              {scheme === 'dark' ? '☀' : '☾'}
            </ActionIcon>
            {primary}
          </Group>
        </div>
      </AppShell.Header>
      <AppShell.Main className="app-main">{children}</AppShell.Main>
    </AppShell>
  );
}
