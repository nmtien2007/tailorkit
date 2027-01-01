import { Alert, Badge, Button, Card, Code, Group, Menu, Modal, Pagination, SegmentedControl, Text, TextInput, Title } from '@mantine/core';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api, ApiError, projectsApi, templatesApi } from '../api';
import { AppTabs } from '../AppTabs';
import { runs, savedExtension } from '../components/extensionTemplates';
import { ArrowRightIcon, AwardIcon, BotIcon, PlusIcon, PuzzleIcon, SearchIcon, TerminalIcon } from '../components/icons';
import { MarkdownPreview } from '../components/MarkdownPreview';
import { NewTemplateModal } from '../components/NewTemplateModal';
import { chooseExtension, chooseTemplate } from '../components/pendingTemplate';
import { OUTLINE } from '../components/templates';
import { ConnectedPill, PageFooter } from '../PageParts';
import { Shell } from '../Shell';
import { KINDS, type ExtensionTemplate, type Kind, type ProjectSummary, type SavedTemplate } from '../types';

const PAGE_SIZE = 6;
const CHIPS = 6; // more item names than this would stretch the card
const ONE: Record<Kind, string> = { agents: 'Agent', skills: 'Skill', commands: 'Command' };
const COUNTS = [
  { kind: 'commands' as Kind, icon: <TerminalIcon />, unit: 'cmd' },
  { kind: 'agents' as Kind, icon: <BotIcon />, unit: 'agent' },
  { kind: 'skills' as Kind, icon: <PuzzleIcon />, unit: 'skill' },
];
const FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'flow', label: 'Workflows' },
  { value: 'item', label: 'Agents & Skills' },
  { value: 'hooks', label: 'MCP & Hooks' },
  { value: 'mine', label: 'My Saved' },
];

const OUTLINES: SavedTemplate[] = KINDS.map((kind) => ({
  id: `outline-${kind}`,
  type: 'item',
  name: `${ONE[kind]} outline`,
  description: `A blank structure for a new ${ONE[kind].toLowerCase()}, with the headings to fill in.`,
  items: [{ kind, item: { name: `${ONE[kind]} outline`, origin: 'custom', status: 'active', body: OUTLINE[kind] } }],
}));

/** What a hook or server runs, in full, for reading before it is used. */
function details(x: ExtensionTemplate) {
  const block = (text: string) => `~~~\n${text}\n~~~`;
  const scripts = x.type === 'hook' ? x.hook.files ?? [] : [];
  return [
    x.description,
    block(x.type === 'hook' ? runs(x) : JSON.stringify(x.server.config, null, 2)),
    ...scripts.map((f) => `**Script ${f.path}**\n\n${block(f.text)}`),
    x.needs && `Needs ${x.needs}.`,
    x.source && `[Source: ${x.type === 'hook' && x.hook.target === 'hermes' ? 'Hermes' : 'Claude Code'} docs](${x.source})`,
  ].filter(Boolean).join('\n\n');
}

export function TemplatesPage({ go }: { go: (hash: string) => void }) {
  const [data, setData] = useState<{ builtin: SavedTemplate[]; saved: SavedTemplate[] } | null>(null);
  const [library, setLibrary] = useState<ExtensionTemplate[]>([]);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [shown, setShown] = useState<{ title: string; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await templatesApi.list());
      setLibrary((await api.extensionTemplates()).templates);
      setProjects((await projectsApi.list()).projects);
    } catch (e) {
      setError((e as ApiError).message);
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const remove = async (t: SavedTemplate) => {
    if (!window.confirm(`Delete the template “${t.name}”? Projects that used it are not changed.`)) return;
    try {
      await templatesApi.remove(t.id);
    } catch (e) {
      setError((e as ApiError).message);
    }
    await load();
  };

  const use = (choose: () => void, project: string) => {
    choose();
    go(`#/p/${project}/5`);
  };

  const projectMenu = (choose: () => void) => (
    <Menu withinPortal position="bottom-end">
      <Menu.Target><Button disabled={!projects.length} rightSection={<ArrowRightIcon />}>Use template</Button></Menu.Target>
      <Menu.Dropdown mah={320} style={{ overflowY: 'auto' }}>
        <Menu.Label>Use in which project?</Menu.Label>
        {projects.map((p) => <Menu.Item key={p.id} onClick={() => use(choose, p.id)}>{p.name}</Menu.Item>)}
      </Menu.Dropdown>
    </Menu>
  );

  // one list of cards: flows, prompts, then hooks and MCP servers
  const own = new Set(data?.saved.map((t) => t.id));
  const prompts = data ? [...data.builtin, ...data.saved, ...OUTLINES] : [];
  const extensions = [
    ...library.map((x) => ({ id: x.id, extension: x, saved: undefined as SavedTemplate | undefined })),
    ...(data?.saved ?? []).filter((t) => t.extension).map((t) => ({ id: t.id, extension: savedExtension(t), saved: t })),
  ];
  const all = [
    ...prompts.filter((t) => !t.extension).map((t) => ({
      id: t.id, type: t.type as string, mine: own.has(t.id), render: () => card(t),
      text: [t.name, t.description, ...t.items.map((e) => `${e.item.name} ${e.item.description ?? ''}`)],
    })),
    ...extensions.map(({ id, extension: x, saved }) => ({
      id, type: 'hooks', mine: !!saved, render: () => extensionCard(id, x, saved),
      text: [x.title, x.description, runs(x)],
    })),
  ];
  const needle = query.trim().toLowerCase();
  const matched = all
    .filter((t) => filter === 'all' || (filter === 'mine' ? t.mine : t.type === filter))
    .filter((t) => t.text.some((text) => text?.toLowerCase().includes(needle)));
  const pages = Math.max(1, Math.ceil(matched.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const visible = matched.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  const origin = (saved?: SavedTemplate) => (saved
    ? <Badge size="lg" variant="light" radius="xl" tt="none" color="blue">Saved by you</Badge>
    : <Badge size="lg" variant="light" radius="xl" tt="none" color="green" leftSection={<AwardIcon size={13} />}>Built-in</Badge>);

  const foot = (saved: SavedTemplate | undefined, action: ReactNode) => (
    <div className="home-card-foot">
      <span>{saved ? `Saved ${new Date(saved.createdAt!).toLocaleDateString()}` : 'Created by Tailorkit'}</span>
      <Group gap={8} wrap="nowrap">
        {saved && <Button variant="subtle" color="red" onClick={() => void remove(saved)}>Delete</Button>}
        {action}
      </Group>
    </div>
  );

  const extensionCard = (id: string, x: ExtensionTemplate, saved?: SavedTemplate) => (
    <Card key={id} withBorder className="tpl-card">
      <Title order={4}>{x.title}</Title>
      <Group gap={8}>
        <Badge size="lg" variant="light" radius="xl" tt="none" color={x.type === 'hook' ? 'red' : 'pink'}>
          {x.type === 'hook' ? `${x.hook.target === 'hermes' ? 'Hermes hook' : 'Hook'} · ${x.hook.event}` : 'MCP server'}
        </Badge>
        {origin(saved)}
      </Group>
      <Text className="tpl-desc">{x.description}</Text>
      <Code block className="tpl-code">{runs(x)}</Code>
      <div className="tpl-items">
        <Button size="compact-xs" variant="default" onClick={() => setShown({ title: x.title, text: details(x) })}>Details</Button>
      </div>
      {foot(saved, projectMenu(() => chooseExtension(x)))}
    </Card>
  );

  const card = (t: SavedTemplate) => {
    const flow = t.type === 'flow';
    return (
      <Card key={t.id} withBorder className="tpl-card">
        <Title order={4}>{t.name}</Title>
        <Group gap={8}>
          <Badge size="lg" variant="light" radius="xl" tt="none" color={flow ? 'grape' : 'teal'}>{flow ? 'Workflow' : ONE[t.items[0].kind]}</Badge>
          {origin(own.has(t.id) ? t : undefined)}
        </Group>
        <Text className="tpl-desc">{t.description ?? (flow ? `Your saved flow of ${t.items.length} items.` : t.items[0].item.description)}</Text>
        {flow && (
          <>
            <div className="home-facts">
              {COUNTS.map(({ kind, icon, unit }) => {
                const n = t.items.filter((e) => e.kind === kind).length;
                return <span key={kind}>{icon} {n} {unit}{n === 1 || unit === 'cmd' ? '' : 's'}</span>;
              })}
            </div>
            <div className="tpl-items">
              {t.items.slice(0, CHIPS).map((e) => (
                <Button key={`${e.kind}:${e.item.name}`} size="compact-xs" variant="default" title="Read the instructions"
                  onClick={() => setShown({ title: e.item.name, text: e.item.body ?? e.item.description ?? '' })}>
                  {e.kind === 'commands' ? `/${e.item.name}` : e.item.name}
                </Button>
              ))}
              {t.items.length > CHIPS && <Text size="xs" c="dimmed">+{t.items.length - CHIPS} more</Text>}
            </div>
          </>
        )}
        {foot(own.has(t.id) ? t : undefined, flow
          ? projectMenu(() => chooseTemplate(t.id))
          : <Button variant="default" rightSection={<ArrowRightIcon />} onClick={() => setShown({ title: t.name, text: t.items[0].item.body ?? '' })}>Read</Button>)}
      </Card>
    );
  };

  return (
    <Shell tabs={<AppTabs current="templates" go={go} />} actions={<ConnectedPill />}
      primary={<Button leftSection={<PlusIcon />} onClick={() => setCreating(true)}>New Template</Button>}>
      <div className="home page-enter">
        <div className="home-welcome">
          <div>
            <Title order={1}>Templates Library</Title>
            <Text c="dimmed" size="lg">Reusable flows, prompts, hooks and MCP servers for your projects.</Text>
          </div>
          <TextInput size="lg" radius="md" className="home-search" aria-label="Search templates" placeholder="Search templates…"
            leftSection={<SearchIcon size={18} />} value={query} onChange={(e) => { setQuery(e.currentTarget.value); setPage(1); }} />
        </div>
        {error && <Alert color="red" withCloseButton onClose={() => setError(null)}>{error}</Alert>}
        <div className="tpl-bar">
          <SegmentedControl size="md" color="brand" withItemsBorders={false} data={FILTERS} value={filter} onChange={(v) => { setFilter(v); setPage(1); }} />
          <Text c="dimmed">Showing {visible.length} of {matched.length} templates</Text>
        </div>
        {data && !matched.length && (
          <Text c="dimmed">
            {filter === 'mine' && !needle ? 'Nothing saved yet. Use “New Template”, or “Save” on a project’s Plan step.' : 'No template matches.'}
          </Text>
        )}
        <div className="tpl-grid">{visible.map((t) => t.render())}</div>
        {matched.length > 0 && (
          <div className="tpl-bar">
            <Text c="dimmed">Showing {(current - 1) * PAGE_SIZE + 1}–{(current - 1) * PAGE_SIZE + visible.length} of {matched.length} templates</Text>
            {pages > 1 && <Pagination total={pages} value={current} onChange={setPage} getControlProps={(control) => ({ 'aria-label': `${control} page` })} />}
          </div>
        )}
        <PageFooter />
      </div>
      {creating && <NewTemplateModal onClose={() => setCreating(false)} onSaved={() => { setCreating(false); setFilter('mine'); setPage(1); void load(); }} />}
      <Modal opened={!!shown} onClose={() => setShown(null)} title={shown?.title} size="lg">
        {shown && <MarkdownPreview text={shown.text} />}
      </Modal>
    </Shell>
  );
}
