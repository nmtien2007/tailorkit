import { Alert, Button, Checkbox, Group, Modal, NativeSelect, Radio, Stack, Table, Text, TextInput } from '@mantine/core';
import { useRef, useState, type ChangeEvent } from 'react';
import { api, ApiError } from '../api';
import { sameName } from '../overrides';
import { KINDS, type Hook, type Kind, type McpServer, type ParsedUpload, type Plan, type Upload } from '../types';

const NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const MAX_BYTES = 4_000_000;

type Row = ParsedUpload & { use: boolean; onClash: 'replace' | 'rename' | 'skip'; newName: string };

const base64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(new ApiError(`Cannot read ${file.name}`));
    reader.readAsDataURL(file);
  });

interface Props {
  plan: Plan;
  onClose: () => void;
  onUpload: (uploads: Upload[], replace: boolean, hooks: Hook[], servers: McpServer[]) => Promise<boolean>; // false: nothing was taken
}

/** Mounted only while open. */
export function UploadModal({ plan, onClose, onUpload }: Props) {
  const [rows, setRows] = useState<Row[]>([]);
  const [hooks, setHooks] = useState<Hook[]>([]);
  const [servers, setServers] = useState<McpServer[]>([]);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [replace, setReplace] = useState(false);
  const [sending, setSending] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);

  const read = async (e: ChangeEvent<HTMLInputElement>) => {
    const picked = [...(e.target.files ?? [])];
    e.target.value = '';
    if (!picked.length) return;
    setError(null);
    try {
      if (picked.reduce((sum, f) => sum + f.size, 0) > MAX_BYTES) throw new ApiError('Too large: 4 MB at most');
      const sent = await Promise.all(picked.map(async (f) => ({ path: f.webkitRelativePath || f.name, data: await base64(f) })));
      const found = await api.upload(sent);
      setRows(found.items.map((i) => ({ ...i, use: true, onClash: 'replace', newName: `${i.name}-2` })));
      setHooks(found.hooks);
      setServers(found.mcpServers);
      setSkipped(found.skipped);
    } catch (err) {
      setError((err as ApiError).message);
    }
  };

  const update = (index: number, patch: Partial<Row>) => setRows(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  const kindOf = (r: Row) => `${r.kind}s` as Kind;
  const existing = KINDS.flatMap((kind) => plan[kind].map((i) => ({ kind, name: i.name })));
  // replacing everything: nothing that is there now can get in the way
  const clashes = (r: Row) => !replace && existing.some((i) => sameName(i, { kind: kindOf(r), name: r.name }));
  const finalName = (r: Row) => (clashes(r) && r.onClash === 'rename' ? r.newName : r.name);
  const chosen = rows.filter((r) => r.use && !(clashes(r) && r.onClash === 'skip'));
  const problem = (r: Row) => {
    if (!chosen.includes(r)) return null;
    const name = finalName(r);
    if (!NAME.test(name)) return 'Lowercase letters, digits and “-” only';
    const mine = { kind: kindOf(r), name };
    if (chosen.some((o) => o !== r && sameName({ kind: kindOf(o), name: finalName(o) }, mine))) return 'Two uploads use this name';
    if (clashes(r) && r.onClash === 'rename' && existing.some((i) => sameName(i, mine))) return 'This name is already used';
    return null;
  };
  const count = chosen.length + hooks.length + servers.length;
  const ready = count > 0 && chosen.every((r) => !problem(r));

  const submit = async () => {
    setError(null);
    setSending(true);
    const taken = await onUpload(chosen.map((r) => ({ kind: r.kind, name: finalName(r), form: r.form, text: r.text, files: r.files })), replace && chosen.length > 0, hooks, servers);
    setSending(false);
    if (taken) onClose();
    else setError('Your current work could not be saved as a version, so nothing was replaced.');
  };

  return (
    <Modal opened onClose={onClose} title="Upload agents, skills, commands, hooks and MCP servers" size="xl" zIndex={300}>
      <Stack>
        <input ref={files} type="file" multiple accept=".md,.zip,.json,.sh,.py,.js" hidden data-testid="upload-files" onChange={read} />
        <input ref={folder} type="file" hidden data-testid="upload-folder" onChange={read} {...{ webkitdirectory: '' }} />
        <Group>
          <Button variant="light" onClick={() => files.current?.click()}>Choose files or a .zip</Button>
          <Button variant="light" onClick={() => folder.current?.click()}>Choose a folder</Button>
        </Group>
        <Text size="xs" c="dimmed">
          For example a .claude folder, one skill folder with its scripts, or settings.json with its hook scripts and .mcp.json. Text files only; CLAUDE.md and rules are not taken, and from settings.json only the hooks.
        </Text>
        {rows.length > 0 && (
          <>
            <Radio.Group value={replace ? 'replace' : 'add'} onChange={(v) => setReplace(v === 'replace')} label="What happens to what is there now">
              <Stack gap={6} mt={6}>
                <Radio value="add" label="Add: keep the current items" />
                <Radio value="replace" label="Replace everything: take all other items out of the flow (nothing is deleted)" />
              </Stack>
            </Radio.Group>
            <Table fz="sm">
              <Table.Tbody>
                {rows.map((r, i) => (
                  <Table.Tr key={r.source}>
                    <Table.Td w={36}>
                      <Checkbox aria-label={`Upload ${r.name}`} checked={r.use} onChange={(e) => update(i, { use: e.currentTarget.checked })} />
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm" fw={500}>{r.name}</Text>
                      <Text size="xs" c="dimmed">{r.source}{r.files.length ? ` + ${r.files.length} files` : ''}</Text>
                    </Table.Td>
                    <Table.Td w={130}>
                      <NativeSelect
                        aria-label={`Kind of ${r.name}`}
                        disabled={r.kindFixed}
                        data={['agent', 'skill', 'command']}
                        value={r.kind}
                        onChange={(e) => update(i, { kind: e.currentTarget.value as Row['kind'] })}
                      />
                    </Table.Td>
                    <Table.Td w={230}>
                      {clashes(r) && (
                        <NativeSelect
                          aria-label={`Name ${r.name} is taken`}
                          data={[{ value: 'replace', label: 'Name taken: replace it' }, { value: 'rename', label: 'Name taken: rename' }, { value: 'skip', label: 'Name taken: skip' }]}
                          value={r.onClash}
                          onChange={(e) => update(i, { onClash: e.currentTarget.value as Row['onClash'] })}
                        />
                      )}
                      {((clashes(r) && r.onClash === 'rename') || (!NAME.test(r.name) && r.use)) && (
                        <TextInput aria-label={`New name for ${r.name}`} mt={4} value={r.newName} onChange={(e) => update(i, { newName: e.currentTarget.value })} />
                      )}
                      {problem(r) && <Text size="xs" c="red">{problem(r)}</Text>}
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </>
        )}
        {hooks.length + servers.length > 0 && (
          <Alert color="blue" title="Hooks and MCP servers">
            <Text size="sm">They run commands, so they are added switched off. Read them in “Hooks & MCP”, then switch them on.</Text>
            {hooks.map((h) => <Text key={h.name} size="xs" ff="monospace">{h.event}{h.matcher ? ` (${h.matcher})` : ''}: {h.handler.command ?? h.handler.type}</Text>)}
            {servers.map((s) => <Text key={s.name} size="xs" ff="monospace">MCP {s.name}: {s.config.url ?? [s.config.command, ...(s.config.args ?? [])].join(' ')}</Text>)}
          </Alert>
        )}
        {skipped.length > 0 && (
          <Alert color="yellow" title={`Not taken (${skipped.length})`}>
            {skipped.slice(0, 20).map((s) => <Text key={s} size="xs">{s}</Text>)}
          </Alert>
        )}
        {error && <Alert color="red">{error}</Alert>}
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>Cancel</Button>
          <Button disabled={!ready} loading={sending} onClick={() => void submit()}>{replace && chosen.length ? 'Replace with' : 'Add'} {count} item{count === 1 ? '' : 's'}</Button>
        </Group>
      </Stack>
    </Modal>
  );
}
