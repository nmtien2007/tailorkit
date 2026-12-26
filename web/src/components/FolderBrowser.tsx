import { ActionIcon, Alert, Anchor, Badge, Button, Checkbox, Group, Loader, ScrollArea, Text, TextInput, UnstyledButton } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import type { FolderEntry, FolderListing, Spec } from '../types';
import { ChevronIcon, FolderIcon, SearchIcon } from './icons';

interface Props {
  start: string; // empty or unusable = home folder
  onPick: (path: string) => void; // a folder was highlighted
  onDone: () => void; // "Select folder": the browser can close
}

const TAG_COLORS: Record<string, string> = { Python: 'teal', Go: 'cyan', TS: 'blue', JS: 'yellow', Rust: 'orange', Java: 'red', 'C#': 'grape', Ruby: 'pink', PHP: 'indigo' };
const LABELS: Record<string, string> = { typescript: 'TypeScript', javascript: 'JavaScript', csharp: 'C#', php: 'PHP', sql: 'SQL',
  fastapi: 'FastAPI', nestjs: 'NestJS', nextjs: 'Next.js', sveltekit: 'SvelteKit', sqlalchemy: 'SQLAlchemy', 'aspnet-core': 'ASP.NET Core',
};
const label = (name: string) => LABELS[name] ?? name.charAt(0).toUpperCase() + name.slice(1);

type Found = { path: string; spec: Spec | null }; // spec null = still scanning

/** The local server lists the folders: a browser's own dialog never reveals absolute paths. */
export function FolderBrowser({ start, onPick, onDone }: Props) {
  const [listing, setListing] = useState<FolderListing | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [found, setFound] = useState<Found | null>(null);
  const [query, setQuery] = useState('');
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const wanted = useRef<string | null>(null);

  const load = async (path: string, showHidden = hidden) => {
    const request = ++latest.current;
    setError(null);
    try {
      const res = await api.browse(path, showHidden);
      if (request !== latest.current) return;
      if (res.path !== listing?.path) setQuery('');
      setListing(res);
    } catch (err) {
      if (request !== latest.current) return;
      // a mistyped starting path should not leave the panel empty
      if (!listing && path) return load('', showHidden);
      setError((err as ApiError).message);
    }
  };

  // eslint-disable-next-line react-hooks/exhaustive-deps -- open the start folder once, on mount
  useEffect(() => { load(start); }, []);

  /** Highlights a folder. One that looks like a project is also scanned, to say what was detected. */
  const pick = async (entry: FolderEntry) => {
    setSelected(entry.path);
    onPick(entry.path);
    wanted.current = entry.path;
    if (!entry.tag) return setFound(null);
    setFound({ path: entry.path, spec: null });
    const res = await api.scan(entry.path).catch(() => null);
    if (wanted.current === entry.path) setFound(res ? { path: entry.path, spec: res.spec } : null);
  };

  const home = listing?.places.find((p) => p.kind === 'home')?.path;
  const drives = listing?.places.filter((p) => p.kind === 'drive') ?? [];
  const folders = listing?.entries.filter((e) => e.isDir && e.name.toLowerCase().includes(query.toLowerCase())) ?? [];
  const facts = found?.spec?.project.facts;

  return (
    <div className="fb">
      <Group className="fb-bar" justify="space-between" gap="sm">
        <Group gap={4} style={{ minWidth: 0 }}>
          <ActionIcon variant="subtle" color="gray" aria-label="Up one level" title="Up one level" disabled={!listing?.parent} onClick={() => load(listing!.parent!)}>↑</ActionIcon>
          <FolderIcon />
          {listing && crumbs(listing.path, home).map((c) => (
            <Group key={c.path} gap={4} wrap="nowrap">
              <Anchor component="button" type="button" size="sm" c="inherit" onClick={() => load(c.path)}>{c.name}</Anchor>
              <Text size="sm" c="dimmed">/</Text>
            </Group>
          ))}
          {drives.length > 1 && drives.map((d) => <Button key={d.path} size="compact-xs" variant="default" onClick={() => load(d.path)}>{d.name}</Button>)}
        </Group>
        <Group gap="md">
          <TextInput size="xs" w={220} aria-label="Search folders" placeholder="Search folders..." leftSection={<SearchIcon size={14} />} value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
          <Checkbox size="xs" radius={3} label="Show hidden" checked={hidden} onChange={(e) => { const on = e.currentTarget.checked; setHidden(on); load(listing?.path ?? '', on); }} />
        </Group>
      </Group>

      {error && <Alert color="red" py={6} radius={0}>{error}</Alert>}

      <ScrollArea.Autosize mah={280}>
        <div className="fb-list">
          {!listing && <Loader size="sm" m="md" />}
          {folders.map((e) => (
            <div key={e.path} className="fb-row" data-selected={e.path === selected || undefined}>
              <UnstyledButton className="fb-pick" aria-pressed={e.path === selected} title="Click to select, double click to open" onClick={() => pick(e)} onDoubleClick={() => load(e.path)}>
                <FolderIcon />
                <span className="fb-name">{e.name}</span>
                {e.path === selected && <Badge variant="outline" radius="xl" tt="none">Selected</Badge>}
                {e.tag && (
                  <Badge variant="light" radius="xl" tt="none" color={TAG_COLORS[e.tag.split(' / ')[0]] ?? 'gray'}>
                    {e.tag}{found?.path === e.path && facts?.frameworks?.[0] && ` • ${label(facts.frameworks[0])}`}
                  </Badge>
                )}
              </UnstyledButton>
              <ActionIcon variant="subtle" color="gray" mr={4} aria-label={`Open ${e.name}`} title="Open folder" onClick={() => load(e.path)}><ChevronIcon /></ActionIcon>
            </div>
          ))}
          {listing && folders.length === 0 && <Text size="sm" c="dimmed" ta="center" py="md">{query ? 'No matching folders.' : 'No folders in here.'}</Text>}
          {listing?.truncated && <Text size="xs" c="dimmed" ta="center">The list is cut short: type the path instead.</Text>}
        </div>
      </ScrollArea.Autosize>

      <Group className="fb-foot" justify="space-between" wrap="nowrap">
        <Text size="sm" c="dimmed" style={{ minWidth: 0 }}>
          {selected ? `Selected: ${selected}` : 'Click a folder to select it'}
          {found?.path === selected && (facts
            ? ` • Detected: ${label(facts.languages[0].name)}${facts.frameworks?.length ? ` (${facts.frameworks.map(label).join(', ')})` : ''}, ${facts.stats?.files ?? 0} files`
            : ' • Detecting…')}
        </Text>
        <Button size="xs" variant="default" style={{ flex: 'none' }} disabled={!selected} onClick={onDone}>Select folder</Button>
      </Group>
    </div>
  );
}

/** Each part of the path with where it leads; the home folder is shortened to "~". */
function crumbs(path: string, home?: string): { name: string; path: string }[] {
  const sep = path.startsWith('/') ? '/' : '\\';
  const parts = path.split(sep).filter(Boolean);
  const all = parts.map((name, i) => {
    const joined = parts.slice(0, i + 1).join(sep);
    return { name, path: sep === '/' ? `/${joined}` : i === 0 ? `${joined}\\` : joined };
  });
  if (home && (path === home || path.startsWith(home + sep))) {
    return [{ name: '~', path: home }, ...all.filter((c) => c.path.length > home.length)];
  }
  return sep === '/' ? [{ name: 'Computer', path: '/' }, ...all] : all;
}
