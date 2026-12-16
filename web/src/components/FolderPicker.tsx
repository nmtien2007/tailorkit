import {
  ActionIcon, Alert, Anchor, Box, Button, Checkbox, Group, Loader, Modal, NavLink, ScrollArea, SegmentedControl, Stack,
  Text, TextInput, UnstyledButton,
} from '@mantine/core';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../api';
import type { FolderEntry, FolderListing, Place } from '../types';

interface Props {
  start: string; // empty or unusable = home folder
  onClose: () => void;
  onSelect: (path: string) => void;
}

type History = { stack: string[]; index: number };

/** Looks like a file manager. The local server lists the folders: a browser's own dialog never reveals absolute paths. */
export function FolderPicker({ start, onClose, onSelect }: Props) {
  const [listing, setListing] = useState<FolderListing | null>(null);
  const [history, setHistory] = useState<History>({ stack: [], index: -1 });
  const [selected, setSelected] = useState<string | null>(null);
  const [typed, setTyped] = useState<string | null>(null); // not null = the path bar is being typed in
  const [query, setQuery] = useState('');
  const [hidden, setHidden] = useState(false);
  const [view, setView] = useState('grid');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);

  /** History only moves once the folder has actually opened. */
  const load = async (path: string, move?: (h: History, opened: string) => History, showHidden = hidden) => {
    const request = ++latest.current;
    setBusy(true);
    setError(null);
    try {
      const res = await api.browse(path, showHidden);
      if (request !== latest.current) return;
      setListing(res);
      if (move) {
        setHistory((h) => move(h, res.path));
        setSelected(null);
        setQuery('');
      }
      setTyped(null);
    } catch (err) {
      if (request !== latest.current) return;
      // a mistyped starting path should not leave the window empty
      if (!listing && path) return load('', move, showHidden);
      setError((err as ApiError).message);
    }
    setBusy(false);
  };

  const open = (path: string) => load(path, (h, p) => {
    if (p === h.stack[h.index]) return h;
    const stack = [...h.stack.slice(0, h.index + 1), p];
    return { stack, index: stack.length - 1 };
  });
  const go = (step: number) => load(history.stack[history.index + step], (h) => ({ ...h, index: h.index + step }));

  // eslint-disable-next-line react-hooks/exhaustive-deps -- open the start folder once, on mount
  useEffect(() => { open(start); }, []);

  const choose = (path: string) => {
    onSelect(path);
    onClose();
  };

  const entries = listing?.entries.filter((e) => e.name.toLowerCase().includes(query.toLowerCase())) ?? [];
  const target = selected ?? listing?.path;

  return (
    <Modal opened onClose={onClose} title="Select project folder" size="min(960px, 95vw)" centered>
      <Stack gap="xs">
        <Group gap={6} wrap="nowrap">
          <ActionIcon variant="default" size="lg" aria-label="Back" title="Back" disabled={history.index <= 0} onClick={() => go(-1)}>←</ActionIcon>
          <ActionIcon variant="default" size="lg" aria-label="Forward" title="Forward" disabled={history.index >= history.stack.length - 1} onClick={() => go(1)}>→</ActionIcon>
          <ActionIcon variant="default" size="lg" aria-label="Up one level" title="Up one level" disabled={!listing?.parent} onClick={() => open(listing!.parent!)}>↑</ActionIcon>
          {typed === null ? (
            <Group className="fp-pathbar" gap={2} wrap="nowrap" onClick={() => setTyped(listing?.path ?? '')} title="Click empty space to type a path">
              {listing && crumbs(listing.path).map((c, i) => (
                <Group key={c.path} gap={2} wrap="nowrap">
                  {i > 0 && <Text size="sm" c="dimmed">›</Text>}
                  <Anchor component="button" type="button" size="sm" c="inherit" px={4} style={{ whiteSpace: 'nowrap' }} onClick={(e) => { e.stopPropagation(); open(c.path); }}>{c.name}</Anchor>
                </Group>
              ))}
            </Group>
          ) : (
            <TextInput
              flex={1} autoFocus aria-label="Folder path" value={typed}
              onChange={(e) => setTyped(e.currentTarget.value)}
              onBlur={() => setTyped(null)}
              onKeyDown={(e) => { if (e.key === 'Enter') open(typed); }}
            />
          )}
          <TextInput w={180} aria-label="Search this folder" placeholder="Search this folder" value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
        </Group>

        {error && <Alert color="red" py={6}>{error}</Alert>}

        <Group align="stretch" gap={0} wrap="nowrap" className="fp-body">
          <Box className="fp-sidebar" visibleFrom="sm">
            {listing?.places.map((p) => (
              <NavLink key={p.path} component="button" type="button" label={p.name} leftSection={<PlaceIcon kind={p.kind} />} active={p.path === listing.path} onClick={() => open(p.path)} />
            ))}
          </Box>
          <ScrollArea h={380} flex={1} onClick={() => setSelected(null)}>
            {!listing && busy && <Loader size="sm" m="md" />}
            {view === 'list' && entries.length > 0 && (
              <div className="fp-row fp-head"><span /><span>Name</span><span>Date modified</span></div>
            )}
            <div className={view === 'grid' ? 'fp-grid' : undefined}>
              {entries.map((e) => (
                <Item key={e.path} entry={e} view={view} selected={e.path === selected} onSelect={setSelected} onOpen={open} />
              ))}
            </div>
            {listing && entries.length === 0 && <Text size="sm" c="dimmed" ta="center" mt="xl">{query ? 'No matching items.' : 'This folder is empty.'}</Text>}
          </ScrollArea>
        </Group>

        <Group justify="space-between">
          <Group gap="md">
            <SegmentedControl size="xs" value={view} onChange={setView} data={[{ value: 'grid', label: 'Icons' }, { value: 'list', label: 'List' }]} />
            <Checkbox size="xs" radius={3} label="Hidden items" checked={hidden} onChange={(e) => { const on = e.currentTarget.checked; setHidden(on); setSelected(null); load(listing?.path ?? '', undefined, on); }} />
            {busy && listing && <Loader size="xs" />}
          </Group>
          <Text size="xs" c="dimmed">{entries.length} items{listing?.truncated && ' (list cut short: type the path instead)'}</Text>
        </Group>

        <Group justify="space-between" wrap="nowrap">
          <Text size="sm" truncate>Folder: <b>{target}</b></Text>
          <Group wrap="nowrap">
            <Button variant="default" onClick={onClose}>Cancel</Button>
            <Button disabled={!target} onClick={() => choose(target!)}>Select folder</Button>
          </Group>
        </Group>
      </Stack>
    </Modal>
  );
}

interface ItemProps {
  entry: FolderEntry;
  view: string;
  selected: boolean;
  onSelect: (path: string) => void;
  onOpen: (path: string) => void;
}

/** Click selects, double click (or Enter) opens. Files are shown for orientation only. */
function Item({ entry, view, selected, onSelect, onOpen }: ItemProps) {
  return (
    <UnstyledButton
      className={view === 'grid' ? 'fp-tile' : 'fp-row'}
      data-selected={selected || undefined}
      disabled={!entry.isDir}
      title={entry.name}
      onClick={(e) => { e.stopPropagation(); onSelect(entry.path); }}
      onDoubleClick={() => onOpen(entry.path)}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onOpen(entry.path); } }}
    >
      {entry.isDir ? <FolderIcon size={view === 'grid' ? 48 : 18} /> : <FileIcon size={view === 'grid' ? 48 : 18} />}
      <span className="fp-name">{entry.name}</span>
      {view === 'list' && <span className="fp-date">{entry.modified ? new Date(entry.modified * 1000).toLocaleString() : ''}</span>}
    </UnstyledButton>
  );
}

/** "/home/a" → "/", "home", "a" · "C:\Users\a" → "C:", "Users", "a", each with the path it leads to. */
function crumbs(path: string): { name: string; path: string }[] {
  const sep = path.startsWith('/') ? '/' : '\\';
  const parts = path.split(sep).filter(Boolean);
  const root = sep === '/' ? [{ name: 'Computer', path: '/' }] : [];
  return root.concat(parts.map((name, i) => {
    const joined = parts.slice(0, i + 1).join(sep);
    return { name, path: sep === '/' ? `/${joined}` : i === 0 ? `${joined}\\` : joined };
  }));
}

const FolderIcon = ({ size }: { size: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
    <path fill="#e0a526" d="M2 6a2 2 0 0 1 2-2h5l2 2.5h9a2 2 0 0 1 2 2V10H2z" />
    <path fill="#ffca4d" d="M2 9h20v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2z" />
  </svg>
);

const FileIcon = ({ size }: { size: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2" aria-hidden="true">
    <path d="M6 3h8l5 5v13H6zM14 3v5h5" />
  </svg>
);

const PlaceIcon = ({ kind }: { kind: Place['kind'] }) => {
  if (kind === 'folder') return <FolderIcon size={16} />;
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <path d={kind === 'home' ? 'M3 11l9-8 9 8M5 10v10h14V10' : 'M3 5h18v11H3zM8 20h8M12 16v4'} />
    </svg>
  );
};
