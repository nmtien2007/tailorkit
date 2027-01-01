/** Small pieces the screens outside a project share. */
import { Text } from '@mantine/core';
import { LockIcon } from './components/icons';
import { useAbout } from './settings';

export const ConnectedPill = () => <span className="home-pill"><span className="home-dot" /> SQLite • Connected</span>;

export function PageFooter() {
  const about = useAbout();
  if (!about) return null;
  return (
    <Text size="sm" c="dimmed" ta="center">
      <LockIcon /> SQLite database local: {about.storage.database} • Version {about.version} • Your work stays on this machine; only benchmark runs call Claude
    </Text>
  );
}
