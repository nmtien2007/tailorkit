import {
  ActionIcon, Alert, Badge, Button, CopyButton, Group, Menu, SegmentedControl, Stack, Text, Textarea, TextInput, Title,
} from '@mantine/core';
import { Fragment, useState, type ReactNode } from 'react';
import { AlertIcon, ChevronIcon, CopyIcon, FileIcon, FilterIcon, FolderIcon, LockIcon, SearchIcon } from '../components/icons';
import { IssueList } from '../components/IssueList';
import type { FileEdit, OutFile, Preview } from '../types';

const KIND_COLORS: Record<string, string> = {
  agent: 'grape', rule: 'cyan', skill: 'teal', command: 'blue', context: 'orange', doc: 'gray', wiki: 'indigo',
};

const tokens = (n: number) => `${n.toLocaleString()} tokens`;

/** `.claude/agents/x.md` belongs to `.claude/agents`; files at the root have no folder. */
const folderOf = (path: string) => path.split('/').slice(0, -1).slice(0, 2).join('/');

function KindBadge({ kind }: { kind: string }) {
  return <Badge size="sm" variant="light" color={KIND_COLORS[kind] ?? 'gray'}>{kind}</Badge>;
}

function FileTree({ files, conflicts, selected, onSelect }: {
  files: OutFile[]; conflicts: string[]; selected?: string; onSelect: (path: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<string | null>(null);
  const [closed, setClosed] = useState<string[]>([]);

  const needle = query.trim().toLowerCase();
  const kinds = [...new Set(files.map((f) => f.kind))].sort();
  const folders = new Map<string, OutFile[]>();
  for (const f of files) {
    if ((kind && f.kind !== kind) || !f.path.toLowerCase().includes(needle)) continue;
    const folder = folderOf(f.path);
    folders.set(folder, [...(folders.get(folder) ?? []), f]);
  }

  const row = (f: OutFile, folder: string) => (
    <button
      key={f.path}
      type="button"
      className="pv-file"
      aria-current={f.path === selected || undefined}
      title={f.path}
      onClick={() => onSelect(f.path)}
    >
      <FileIcon />
      <span className="pv-name">{folder ? f.path.slice(folder.length + 1) : f.path}</span>
      {conflicts.includes(f.path) && <Badge size="sm" color="orange">merge</Badge>}
      <KindBadge kind={f.kind} />
      <span className="pv-tokens">{tokens(f.tokens)}</span>
    </button>
  );

  return (
    <div className="pv-panel">
      <div className="pv-head">
        <TextInput
          style={{ flex: 1 }}
          aria-label="Search files"
          placeholder="Search files..."
          leftSection={<SearchIcon />}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
        />
        <Menu position="bottom-end">
          <Menu.Target>
            <ActionIcon variant={kind ? 'light' : 'subtle'} color={kind ? undefined : 'gray'} size="lg" aria-label="Filter by kind">
              <FilterIcon />
            </ActionIcon>
          </Menu.Target>
          <Menu.Dropdown>
            {[null, ...kinds].map((k) => (
              <Menu.Item key={k ?? 'all'} aria-current={k === kind || undefined} rightSection={k === kind ? '✓' : null} onClick={() => setKind(k)}>
                {k ?? 'all kinds'}
              </Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
      </div>
      <div className="pv-scroll">
        {folders.size === 0 && <Text size="sm" c="dimmed" p="sm">No file matches.</Text>}
        {[...folders].map(([folder, list]) => {
          if (!folder) return <Fragment key="root">{list.map((f) => row(f, folder))}</Fragment>;
          const open = needle !== '' || !closed.includes(folder);
          return (
            <Fragment key={folder}>
              <button
                type="button"
                className="pv-folder"
                aria-expanded={open}
                onClick={() => setClosed(open ? [...closed, folder] : closed.filter((c) => c !== folder))}
              >
                <span className="pv-chevron"><ChevronIcon /></span>
                <FolderIcon />
                <span className="pv-name">{folder}</span>
                <span className="pv-tokens">{tokens(list.reduce((sum, f) => sum + f.tokens, 0))}</span>
              </button>
              {open && <div className="pv-children">{list.map((f) => row(f, folder))}</div>}
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}

/** Light colouring only: Markdown headings and `key:` lines. */
function colour(line: string): ReactNode {
  if (/^#{1,6} /.test(line)) return <span className="pv-heading">{line}</span>;
  const key = /^(\s*)([A-Za-z_][\w-]*:)(\s.*|)$/.exec(line);
  if (!key) return line;
  return <>{key[1]}<span className="pv-key">{key[2]}</span>{key[3]}</>;
}

interface Line { no: number; text: string; cls?: string }

function Row({ line, children }: { line: Line; children?: ReactNode }) {
  return (
    <div className={`pv-line ${line.cls ?? ''}`}>
      <span className="pv-no" aria-hidden="true">{line.no}</span>
      <span className="pv-text">{children ?? line.text}</span>
    </div>
  );
}

/** The file with line numbers; each locked region is drawn as a box, its marker lines as the box's title and edge. */
function Content({ text }: { text: string }) {
  const blocks: { locked: boolean; lines: Line[] }[] = [];
  let locked = false;
  text.replace(/\n$/, '').split('\n').forEach((raw, i) => {
    if (raw.includes('<!-- locked:start -->')) locked = true;
    if (blocks.at(-1)?.locked !== locked) blocks.push({ locked, lines: [] });
    blocks.at(-1)!.lines.push({ no: i + 1, text: raw });
    if (raw.includes('<!-- locked:end -->')) locked = false;
  });

  return (
    <div className="pv-code">
      {blocks.map((block) => (
        <div key={block.lines[0].no} className={block.locked ? 'pv-locked' : undefined}>
          {block.lines.map((line) => {
            if (line.text.includes('<!-- locked:start -->')) {
              return <Row key={line.no} line={line}><span className="pv-lock"><LockIcon /> Locked rule • Always included</span></Row>;
            }
            if (line.text.includes('<!-- locked:end -->')) return <Row key={line.no} line={line}> </Row>;
            return <Row key={line.no} line={line}>{colour(line.text)}</Row>;
          })}
        </div>
      ))}
    </div>
  );
}

function Diff({ file }: { file: OutFile }) {
  if (!file.diff) return <Alert m="sm">{file.diff === '' ? 'Identical to your file.' : file.kind === 'hook' || file.kind === 'mcp' ? 'Your file was not opened, as it may hold keys. Merge the entries by hand.' : 'Your existing file could not be read, so there is no diff.'}</Alert>;
  return (
    <div className="pv-code">
      {file.diff.replace(/\n$/, '').split('\n').map((text, i) => (
        <Row key={i} line={{ no: i + 1, text, cls: text.startsWith('+') ? 'line-add' : text.startsWith('-') ? 'line-del' : undefined }} />
      ))}
    </div>
  );
}

const MAX_FILE_CHARS = 60000; // as the server's schema

interface Props {
  preview: Preview | null;
  edits: Record<string, FileEdit>;
  onEdits: (edits: Record<string, FileEdit>) => void;
}

export function PreviewStep({ preview, edits, onEdits }: Props) {
  const [path, setPath] = useState<string | null>(null);
  const [view, setView] = useState('new');
  const [editing, setEditing] = useState(false);
  if (!preview) return <Alert>Building the preview…</Alert>;
  const file = preview.files.find((f) => f.path === path) ?? preview.files[0];
  const clash = !!file && preview.conflicts.includes(file.path);
  const editable = !!file && file.suggested !== null;
  const edit = editable ? edits[file.path] : undefined;
  const writing = editable && editing;

  /** Text equal to the suggestion is no edit: the file follows the suggestion again. */
  const write = (text: string | null) => {
    const rest = { ...edits };
    delete rest[file.path];
    const suggested = file.suggested!;
    onEdits(text === null || text === suggested ? rest : { ...rest, [file.path]: { text, base: edits[file.path]?.base ?? suggested } });
  };

  return (
    <Stack>
      <Title order={2}>Preview</Title>
      <Text c="dimmed">
        {preview.files.length} files • ~{tokens(preview.estimates.total)} • Highlighted blocks are locked rules and are always included.
      </Text>
      <IssueList issues={preview.issues} />
      {preview.conflicts.length > 0 && (
        <Alert color="orange" variant="outline" className="pv-warning" icon={<AlertIcon size={22} />} title={`${preview.conflicts.length} file(s) already exist in your project`}>
          They go to <code>.claude/_merge/</code> in the zip. Nothing of yours is overwritten.
        </Alert>
      )}
      <div className="pv-grid">
        <FileTree files={preview.files} conflicts={preview.conflicts} selected={file?.path} onSelect={setPath} />
        {file && (
          <div className="pv-panel">
            <div className="pv-head">
              <Text fw={600} size="sm" style={{ overflowWrap: 'anywhere' }}>{file.path}</Text>
              <CopyButton value={file.path}>
                {({ copied, copy }) => (
                  <ActionIcon variant="subtle" color={copied ? 'teal' : 'gray'} aria-label="Copy path" onClick={copy}>
                    {copied ? '✓' : <CopyIcon />}
                  </ActionIcon>
                )}
              </CopyButton>
              <Group gap="xs" ml="auto">
                {editable && (
                  <Button size="xs" variant={writing ? 'filled' : 'default'} onClick={() => setEditing(!writing)}>
                    {writing ? 'Done' : 'Edit'}
                  </Button>
                )}
                {edit && (
                  <Button size="xs" variant="subtle" color="gray" onClick={() => window.confirm(`Discard your changes to ${file.path}?`) && write(null)}>
                    Reset
                  </Button>
                )}
                {edit && <Badge color="yellow" variant="light">edited</Badge>}
                {clash && (
                  <SegmentedControl size="xs" data={[{ value: 'new', label: file.origin === 'imported' ? 'Your file' : 'New file' }, { value: 'diff', label: file.origin === 'imported' ? 'Diff in _merge/' : 'Diff with yours' }]} value={view} onChange={setView} />
                )}
                <KindBadge kind={file.kind} />
                <Badge variant="default" radius="xl" size="lg" tt="none">
                  {tokens(file.tokens)}{!file.shipped ? ' · already in your project' : file.userOwned ? ' · yours after export' : ''}
                </Badge>
                <CopyButton value={file.content}>
                  {({ copied, copy }) => (
                    <Button size="xs" variant="default" leftSection={<CopyIcon />} onClick={copy}>{copied ? 'Copied' : 'Copy'}</Button>
                  )}
                </CopyButton>
              </Group>
            </div>
            <div className="pv-scroll" key={`${file.path}:${view}`}>
              {writing ? (
                <Stack gap="xs" p="sm">
                  <Text size="xs" c="dimmed">Saved with your project and exported as written. Locked rules are put back if removed.</Text>
                  <Textarea
                    aria-label={`Edit ${file.path}`}
                    autosize
                    minRows={20}
                    maxLength={MAX_FILE_CHARS}
                    spellCheck={false}
                    styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)', fontSize: 13 } }}
                    value={edit?.text ?? file.content}
                    onChange={(e) => write(e.currentTarget.value)}
                  />
                </Stack>
              ) : view === 'diff' && clash ? <Diff file={file} /> : <Content text={file.content} />}
            </div>
          </div>
        )}
      </div>
    </Stack>
  );
}
