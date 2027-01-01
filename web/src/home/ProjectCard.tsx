import { ActionIcon, Badge, Button, Card, Menu } from '@mantine/core';
import { AlertIcon, ArrowRightIcon, BotIcon, ClockIcon, FileIcon, TrendIcon } from '../components/icons';
import type { ProjectCard as Project } from '../types';
import { ago, percent } from './format';

const STATUS = {
  ok: null,
  changed: { color: 'orange', text: 'Changed since last scan' },
  missing: { color: 'red', text: 'Folder not found' },
};
const LANGUAGE_COLOR: Record<string, string> = { python: 'blue', go: 'cyan', typescript: 'indigo', javascript: 'yellow', rust: 'orange', java: 'red' };
// the scanner reports ids; these are written differently from "first letter upper case"
const LABEL: Record<string, string> = {
  typescript: 'TypeScript', javascript: 'JavaScript', csharp: 'C#', php: 'PHP', fastapi: 'FastAPI', nextjs: 'Next.js', nestjs: 'NestJS',
};
const label = (id: string) => LABEL[id] ?? id.charAt(0).toUpperCase() + id.slice(1);

interface Props {
  project: Project;
  primary: boolean; // the most recent one stands out
  onOpen: () => void;
  onRename: () => void;
  onRelink: () => void;
  onRemove: () => void;
}

export function ProjectCard({ project: p, primary, onOpen, onRename, onRelink, onRemove }: Props) {
  const status = STATUS[p.status];
  return (
    <Card withBorder className="home-card">
      <div className="home-card-head">
        <div className="home-card-name" title={p.path}>
          {p.unsaved && <span className="home-dot" />}
          <b>{p.name}</b>
        </div>
        {p.language && (
          <Badge variant="light" radius="xl" tt="none" color={LANGUAGE_COLOR[p.language] ?? 'teal'}>
            {[p.language, p.framework].flatMap((id) => (id ? [label(id)] : [])).join(' • ')}
          </Badge>
        )}
        {!!p.latestVersion && <Badge variant="light" radius="xl" tt="none" color="brand">v{p.latestVersion}</Badge>}
        <Menu position="bottom-end" withinPortal>
          <Menu.Target>
            <ActionIcon variant="subtle" color="gray" aria-label={`Actions for ${p.name}`}>⋯</ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            <Menu.Item onClick={onRename}>Rename</Menu.Item>
            <Menu.Item onClick={onRelink}>Change folder</Menu.Item>
            <Menu.Item color="red" onClick={onRemove}>Delete</Menu.Item>
          </Menu.Dropdown>
        </Menu>
      </div>
      <div className="home-facts">
        {p.files !== null && <span><FileIcon /> {p.files} files</span>}
        {p.agents !== null && <span><BotIcon /> {p.agents} {p.agents === 1 ? 'agent' : 'agents'}</span>}
        {p.saving !== null
          ? <span><TrendIcon /> {percent(p.saving)} tokens</span>
          : <span><ClockIcon /> Pending benchmark</span>}
      </div>
      <div className="home-flags">
        {p.unsaved && <Badge variant="light" radius="xl" tt="none" color="teal" title="The draft is saved automatically; no version keeps it yet">Auto-saved draft</Badge>}
        {status && <Badge variant="light" radius="xl" tt="none" color={status.color} leftSection={<AlertIcon size={12} />}>{status.text}</Badge>}
      </div>
      <div className="home-card-foot">
        <span>{ago(p.updatedAt)}</span>
        <Button variant={primary ? 'filled' : 'default'} rightSection={<ArrowRightIcon />} onClick={onOpen}>Open Workspace</Button>
      </div>
    </Card>
  );
}
