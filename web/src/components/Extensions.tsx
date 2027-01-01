import { Alert, Button, Card, Code, Group, Modal, MultiSelect, NumberInput, SegmentedControl, Select, Stack, Switch, Table, Text, Textarea, TextInput } from '@mantine/core';
import { useState, type ReactNode } from 'react';
import { ApiError } from '../api';
import type { Hook, HookTarget, McpServer, Overrides } from '../types';
import { ExtensionLibrary } from './ExtensionLibrary';
import { addedNames, hookTarget, withTemplate } from './extensionTemplates';
import { HookIcon, ServerIcon, SparklesIcon } from './icons';
import { ItemFormModal } from './ItemFormModal';
import { Suggestions } from './Suggestions';

const EVENTS = [
  'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'UserPromptSubmit', 'SessionStart', 'SessionEnd',
  'SubagentStart', 'SubagentStop', 'Stop', 'Notification', 'PreCompact',
];
const TARGETS: HookTarget[] = ['claude-code', 'hermes'];
/** What differs between the tools a hook can be written for. */
const TOOL = {
  'claude-code': {
    label: 'Claude Code', events: EVENTS, event: 'PostToolUse', path: '.claude/settings.json',
    subtitle: 'A command Claude Code runs by itself', matcher: 'For tool events, e.g. Edit|Write or Bash. Empty: every time.',
    command: 'Runs in a shell on your machine, without asking.',
  },
  hermes: {
    label: 'Hermes', events: ['pre_tool_call', 'post_tool_call', 'pre_llm_call', 'post_llm_call', 'on_session_start', 'on_session_end', 'subagent_start', 'subagent_stop'],
    event: 'post_tool_call', path: 'docs/ai/hermes-config.yaml',
    subtitle: 'A command Hermes runs by itself. You merge it into ~/.hermes/config.yaml', matcher: 'For tool events, e.g. write_file|patch or terminal. Empty: every time.',
    command: 'Runs on your machine without a shell: &&, | and > do not work. Put those in a script.',
  },
};
const SERVER_PATH: Record<HookTarget, string> = { 'claude-code': '.mcp.json', hermes: TOOL.hermes.path };
const HOOK_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SERVER_NAME = /^[A-Za-z0-9_-]{1,64}$/;
const VAR = /^[A-Za-z_]\w*$/;

const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);
const commandOf = (s: McpServer) => s.config.url ?? [s.config.command, ...(s.config.args ?? [])].join(' ');

interface FormProps<T> {
  value: T | null; // null: a new one
  taken: string[];
  onSave: (value: T) => void | Promise<void>; // a rejection is shown, and the form stays open
  onClose: () => void;
  targets?: string[]; // of the project; without it: every tool (a template)
  title?: string;
  subtitle?: string;
  header?: ReactNode;
  saveLabel?: string;
}

function useSubmit<T>(onSave: FormProps<T>['onSave'], onClose: () => void) {
  const [error, setError] = useState<string | null>(null);
  const submit = async (value: T) => {
    try {
      await onSave(value);
      onClose();
    } catch (e) {
      setError((e as ApiError).message);
    }
  };
  return { error, submit };
}

function actions(label: string, ready: boolean, onClose: () => void, save: () => void) {
  return (
    <>
      <Button variant="default" onClick={onClose}>Cancel</Button>
      <Button variant="gradient" gradient={{ from: 'brand.6', to: 'violet.7' }} leftSection={<SparklesIcon />} disabled={!ready} onClick={save}>{label}</Button>
    </>
  );
}

const MONOSPACE = { input: { fontFamily: 'var(--mantine-font-family-monospace)' } };

export function HookModal({ value, taken, targets = TARGETS, onSave, onClose, title, subtitle, header, saveLabel }: FormProps<Hook>) {
  const { error, submit } = useSubmit(onSave, onClose);
  const [name, setName] = useState(value?.name ?? '');
  const offered = TARGETS.filter((t) => targets.includes(t));
  const first = value ? hookTarget(value) : offered[0] ?? 'claude-code';
  const [target, setTarget] = useState<HookTarget>(first);
  const tool = TOOL[target];
  const [event, setEvent] = useState(value?.event ?? TOOL[first].event);
  const [matcher, setMatcher] = useState(value?.matcher ?? '');
  const [command, setCommand] = useState(value?.handler.command ?? '');
  const [timeout, setTimeoutValue] = useState<number | string>(value?.handler.timeout ?? '');
  const isCommand = !value || value.handler.type === 'command';
  const nameError = name && !HOOK_NAME.test(name) ? 'Lowercase letters, digits and “-” only' : taken.includes(name) ? 'This name is already used' : null;
  const missing = !name ? 'Name is required' : nameError ? 'Check the name' : isCommand && !command.trim() ? 'Command is required' : null;
  const dirty = name !== (value?.name ?? '') || target !== first || event !== (value?.event ?? TOOL[first].event) || matcher !== (value?.matcher ?? '')
    || command !== (value?.handler.command ?? '') || timeout !== (value?.handler.timeout ?? '');

  // event and tool names belong to one tool, so they start again with the other
  const retarget = (next: HookTarget) => {
    setTarget(next);
    setEvent(value && next === first ? value.event : TOOL[next].event);
    setMatcher(value && next === first ? value.matcher ?? '' : '');
  };

  const save = () => {
    const handler = { ...(value?.handler ?? { type: 'command' }) };
    if (isCommand) handler.command = command.trim();
    if (timeout === '') delete handler.timeout;
    else handler.timeout = Number(timeout);
    void submit({
      ...value, name, event, matcher: matcher.trim() || undefined, handler, status: value?.status ?? 'active',
      target: target === 'hermes' ? target : undefined,
      ...(target !== first && { files: undefined }), // scripts read one tool's input
    });
  };

  return (
    <ItemFormModal
      opened
      onClose={onClose}
      icon={HookIcon}
      title={title ?? (value ? `Edit hook ${value.name}` : 'New hook')}
      subtitle={subtitle ?? tool.subtitle}
      path={tool.path}
      dirty={dirty}
      status={{ ready: !missing, text: missing ?? 'Ready to save' }}
      fields={
        <>
          {header}
          <TextInput data-autofocus label="Name" description="Only used here, to tell hooks apart." value={name} error={nameError} onChange={(e) => setName(e.currentTarget.value)} />
          {(offered.length > 1 || !offered.includes(target)) && (
            <div>
              <Text size="sm" fw={500} mb={4}>Runs on</Text>
              <SegmentedControl fullWidth aria-label="Runs on" data={TARGETS.map((t) => ({ value: t, label: TOOL[t].label }))} value={target} onChange={(v) => retarget(v as HookTarget)} />
            </div>
          )}
          <Select label="Event" data={[...new Set([...tool.events, event])]} value={event} allowDeselect={false} onChange={(v) => v && setEvent(v)} />
          <TextInput label="Matcher" description={tool.matcher} value={matcher} onChange={(e) => setMatcher(e.currentTarget.value)} />
          <NumberInput label="Timeout in seconds" placeholder="default" min={1} value={timeout} onChange={setTimeoutValue} />
        </>
      }
      main={
        <>
          {isCommand
            ? <Textarea className="if-fill" label="Command" description={tool.command} styles={MONOSPACE} value={command} onChange={(e) => setCommand(e.currentTarget.value)} />
            : <Code block>{JSON.stringify(value.handler, null, 2)}</Code>}
          {error && <Text c="red" size="sm">{error}</Text>}
        </>
      }
      actions={actions(saveLabel ?? 'Save hook', !missing, onClose, save)}
    />
  );
}

export function ServerModal({ value, taken, agents, targets = ['claude-code'], onSave, onClose, title, subtitle, header, saveLabel }: FormProps<McpServer> & { agents?: string[] }) {
  const { error, submit } = useSubmit(onSave, onClose);
  const config = value?.config;
  const [name, setName] = useState(value?.name ?? '');
  const [type, setType] = useState(config?.url ? (config.type ?? 'http') : 'stdio');
  const [command, setCommand] = useState(config?.command ?? '');
  const [args, setArgs] = useState((config?.args ?? []).join('\n'));
  const [env, setEnv] = useState(Object.entries(config?.env ?? {}).map(([k, v]) => (v === `\${${k}}` ? k : `${k}=${v}`)).join('\n'));
  const [url, setUrl] = useState(config?.url ?? '');
  const [headers, setHeaders] = useState(Object.entries(config?.headers ?? {}).map(([k, v]) => `${k}: ${v}`).join('\n'));
  const [users, setUsers] = useState(value?.agents ?? []);
  const stdio = type === 'stdio';

  const nameError = name && !SERVER_NAME.test(name) ? 'Letters, digits, “-” and “_” only' : taken.includes(name) ? 'This name is already used' : null;
  // never keep a key: a variable name, or a value that refers to one
  const envError = lines(env).some((l) => {
    const [key, ...rest] = l.split('=');
    return !VAR.test(key) || (rest.length > 0 && !rest.join('=').includes('${'));
  }) ? 'One per line: NAME, or NAME=${OTHER_NAME}. Values are not stored here.' : null;
  const headerError = lines(headers).some((l) => !/^[\w-]+:.*\$\{/.test(l)) ? 'One per line, with the key as a variable: Authorization: Bearer ${API_KEY}' : null;
  const missing = !name ? 'Name is required'
    : nameError ? 'Check the name'
    : stdio && !command.trim() ? 'Command is required'
    : stdio && envError ? 'Check the environment variables'
    : !stdio && !url.trim() ? 'URL is required'
    : !stdio && headerError ? 'Check the headers'
    : null;
  // what was typed, compared with what the form opened with
  const typed = JSON.stringify([name, type, command, args, env, url, headers, users]);
  const [opened] = useState(typed);

  const save = () => {
    const next = { ...config };
    for (const key of ['type', 'command', 'args', 'env', 'url', 'headers']) delete next[key];
    if (stdio) {
      Object.assign(next, { command: command.trim() }, lines(args).length && { args: lines(args) });
      const pairs = lines(env).map((l) => {
        const [key, ...rest] = l.split('=');
        return [key, rest.length ? rest.join('=') : `\${${key}}`];
      });
      if (pairs.length) next.env = Object.fromEntries(pairs);
    } else {
      Object.assign(next, { type, url: url.trim() });
      const pairs = lines(headers).map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1).trim()]);
      if (pairs.length) next.headers = Object.fromEntries(pairs);
    }
    void submit({ ...value, name, config: next, agents: users, status: value?.status ?? 'active' });
  };

  return (
    <ItemFormModal
      opened
      onClose={onClose}
      icon={ServerIcon}
      title={title ?? (value ? `Edit MCP server ${value.name}` : 'New MCP server')}
      subtitle={subtitle ?? 'Gives the agent extra tools'}
      path={TARGETS.filter((t) => targets.includes(t)).map((t) => SERVER_PATH[t]).join(' · ')}
      dirty={typed !== opened}
      status={{ ready: !missing, text: missing ?? 'Ready to save' }}
      fields={
        <>
          {header}
          <TextInput data-autofocus label="Name" value={name} error={nameError} onChange={(e) => setName(e.currentTarget.value)} />
          <SegmentedControl data={['stdio', 'http', 'sse']} value={type} onChange={setType} />
          {stdio
            ? <TextInput label="Command" placeholder="npx" value={command} onChange={(e) => setCommand(e.currentTarget.value)} />
            : <TextInput label="URL" placeholder="https://…" value={url} onChange={(e) => setUrl(e.currentTarget.value)} />}
          {agents && (
            <MultiSelect
              label="Agents that may use it"
              description="The server's tools are added to these agents. The main session can always use it."
              data={[...new Set([...agents, ...users])]}
              value={users}
              onChange={setUsers}
            />
          )}
        </>
      }
      main={
        <>
          {stdio ? (
            <>
              <Textarea className="if-fill" label="Arguments, one per line" styles={MONOSPACE} value={args} onChange={(e) => setArgs(e.currentTarget.value)} />
              <Textarea className="if-fill" label="Environment variables" description="Names only: each is read from your environment." styles={MONOSPACE} value={env} error={envError} onChange={(e) => setEnv(e.currentTarget.value)} />
            </>
          ) : (
            <Textarea className="if-fill" label="Headers" styles={MONOSPACE} value={headers} error={headerError} onChange={(e) => setHeaders(e.currentTarget.value)} />
          )}
          {error && <Text c="red" size="sm">{error}</Text>}
        </>
      }
      actions={actions(saveLabel ?? 'Save server', !missing, onClose, save)}
    />
  );
}

interface Props {
  overrides: Overrides;
  onOverrides: (o: Overrides) => void;
  agents: string[];
  projectPath: string;
  autonomy?: string;
  targets: string[];
  onUpload: () => void;
  onKeep: (type: 'hook' | 'mcp', name: string, value: Hook | McpServer) => void;
}

/** Hooks and MCP servers the user writes or uploads. */
export function Extensions({ overrides, onOverrides, agents, projectPath, autonomy, targets, onUpload, onKeep }: Props) {
  // an index, -1 for a new one, null when closed
  const [hook, setHook] = useState<number | null>(null);
  const [server, setServer] = useState<number | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const setHooks = (hooks: Hook[]) => onOverrides({ ...overrides, hooks });
  const setServers = (mcp: McpServer[]) => onOverrides({ ...overrides, mcp });
  const put = <T,>(list: T[], at: number, value: T) => (at < 0 ? [...list, value] : list.map((v, i) => (i === at ? value : v)));
  const without = <T,>(list: T[], at: number) => list.filter((_, i) => i !== at);

  const row = (key: string, item: { name: string; status?: string }, about: string, run: string, on: (active: boolean) => void, keep: () => void, edit: () => void, remove: () => void) => (
    <Table.Tr key={key} opacity={item.status === 'disabled' ? 0.55 : 1}>
      <Table.Td w={56}><Switch aria-label={`Include ${item.name}`} checked={item.status !== 'disabled'} onChange={(e) => on(e.currentTarget.checked)} /></Table.Td>
      <Table.Td w={260}>
        <Text size="sm" fw={500}>{item.name}</Text>
        <Text size="xs" c="dimmed">{about}</Text>
      </Table.Td>
      <Table.Td><Code block style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{run}</Code></Table.Td>
      <Table.Td w={170} ta="right">
        <Button size="compact-xs" variant="subtle" color="gray" aria-label={`Save ${item.name} as template`} onClick={keep}>Save</Button>
        <Button size="compact-xs" variant="subtle" aria-label={`Edit ${item.name}`} onClick={edit}>Edit</Button>
        <Button size="compact-xs" variant="subtle" color="red" aria-label={`Delete ${item.name}`} onClick={() => window.confirm(`Delete ${item.name}?`) && remove()}>Delete</Button>
      </Table.Td>
    </Table.Tr>
  );
  const status = (active: boolean) => (active ? ('active' as const) : ('disabled' as const));

  return (
    <Stack>
      {overrides.hooks.some((h) => h.status !== 'disabled' && !targets.includes(hookTarget(h))) && (
        <Alert color="yellow">A hook that is switched on is written for a tool that is not a target, so it will not be exported.</Alert>
      )}
      <Text size="sm" c="dimmed">
        {targets.includes('claude-code') && 'For Claude Code, hooks go to .claude/settings.json and servers to .mcp.json. If your project already has one of these files, it is not opened: the new one is put under .claude/_merge/ for you to merge. '}
        {targets.includes('hermes') && 'Hermes reads them only from ~/.hermes/config.yaml: you get docs/ai/hermes-config.yaml to merge into it. '}
        Keys are never stored, only ${'{VARIABLE}'} names.
      </Text>
      <Group justify="flex-end" gap="xs">
        <Button variant="light" onClick={() => setBrowsing(true)}>From library</Button>
        <Button variant="light" onClick={onUpload}>Upload</Button>
        <Button variant="light" onClick={() => setHook(-1)}>Add hook</Button>
        <Button variant="light" onClick={() => setServer(-1)}>Add MCP server</Button>
      </Group>
      <Suggestions targets={targets} overrides={overrides} onOverrides={onOverrides} projectPath={projectPath} autonomy={autonomy} />
      <Card withBorder>
        <Text fw={600} mb="xs">Hooks ({overrides.hooks.filter((h) => h.status !== 'disabled').length})</Text>
        {!overrides.hooks.length && <Text size="sm" c="dimmed">None yet. A hook is a command the agent runs by itself, e.g. a formatter after each edit.</Text>}
        <Table fz="sm" verticalSpacing="xs">
          <Table.Tbody>
            {overrides.hooks.map((h, i) => row(
              h.name, h,
              [hookTarget(h) === 'hermes' && 'Hermes', h.event, h.matcher, h.files?.length && `with ${h.files.map((f) => f.path).join(', ')}`].filter(Boolean).join(' · '),
              h.handler.command ?? JSON.stringify(h.handler),
              (active) => setHooks(put(overrides.hooks, i, { ...h, status: status(active) })),
              () => onKeep('hook', h.name, h),
              () => setHook(i),
              () => setHooks(without(overrides.hooks, i)),
            ))}
          </Table.Tbody>
        </Table>
      </Card>
      <Card withBorder>
        <Text fw={600} mb="xs">MCP servers ({overrides.mcp.filter((s) => s.status !== 'disabled').length})</Text>
        {!overrides.mcp.length && <Text size="sm" c="dimmed">None yet. An MCP server gives the agent extra tools, e.g. your issue tracker or database.</Text>}
        <Table fz="sm" verticalSpacing="xs">
          <Table.Tbody>
            {overrides.mcp.map((s, i) => row(
              s.name, s,
              s.agents?.length ? `used by ${s.agents.join(', ')}` : 'main session only',
              commandOf(s),
              (active) => setServers(put(overrides.mcp, i, { ...s, status: status(active) })),
              () => onKeep('mcp', s.name, s),
              () => setServer(i),
              () => setServers(without(overrides.mcp, i)),
            ))}
          </Table.Tbody>
        </Table>
      </Card>
      <Modal opened={browsing} onClose={() => setBrowsing(false)} title="Hooks and MCP servers to add" size="xl">
        {browsing && (
          <ExtensionLibrary
            targets={targets}
            added={addedNames(overrides)}
            onAdd={(t) => onOverrides(withTemplate(overrides, t))}
          />
        )}
      </Modal>
      {hook !== null && (
        <HookModal
          targets={targets}
          value={overrides.hooks[hook] ?? null}
          taken={overrides.hooks.filter((_, i) => i !== hook).map((h) => h.name)}
          onSave={(v) => setHooks(put(overrides.hooks, hook, v))}
          onClose={() => setHook(null)}
        />
      )}
      {server !== null && (
        <ServerModal
          targets={targets}
          value={overrides.mcp[server] ?? null}
          taken={overrides.mcp.filter((_, i) => i !== server).map((s) => s.name)}
          agents={agents}
          onSave={(v) => setServers(put(overrides.mcp, server, v))}
          onClose={() => setServer(null)}
        />
      )}
    </Stack>
  );
}
