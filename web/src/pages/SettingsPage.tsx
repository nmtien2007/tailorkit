import { ActionIcon, Alert, Badge, Button, Card, CopyButton, Group, Kbd, NumberInput, SegmentedControl, Select, SimpleGrid, Slider, Stack, Switch, Text, TextInput, Title, useMantineColorScheme } from '@mantine/core';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError, settingsApi } from '../api';
import { AppTabs } from '../AppTabs';
import { CheckIcon, CopyIcon, DatabaseIcon, DownloadIcon, FileIcon, FolderIcon, KeyboardIcon, PaletteIcon, SparklesIcon } from '../components/icons';
import { MODELS, ModelSelect } from '../components/ModelSelect';
import { ConnectedPill, PageFooter } from '../PageParts';
import { useSetSettings, useSettings } from '../settings';
import { Shell } from '../Shell';
import type { AppSettings, Model, SettingsInfo } from '../types';

const size = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1_048_576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1_048_576).toFixed(1)} MB`);

const SECTIONS = [
  { id: 'storage', label: 'SQLite & Storage', icon: <DatabaseIcon size={18} /> },
  { id: 'models', label: 'AI Models & Benchmark', icon: <SparklesIcon size={18} /> },
  { id: 'export', label: 'Export & Rules', icon: <FileIcon size={18} /> },
  { id: 'appearance', label: 'Appearance & Editor', icon: <PaletteIcon size={18} /> },
  { id: 'shortcuts', label: 'Shortcuts', icon: <KeyboardIcon size={18} /> },
];
const SHORTCUTS: [string, string][] = [
  ['Ctrl / ⌘ + Z', 'Undo, in the instruction editor and the flow editor'],
  ['Ctrl / ⌘ + Shift + Z', 'Redo, in the instruction editor and the flow editor'],
  ['Enter', 'Open the selected benchmark question or run'],
];

function Section({ id, title, extra, children }: { id: string; title: string; extra?: ReactNode; children: ReactNode }) {
  return (
    <Card withBorder id={`set-${id}`} className="set-section">
      <Group gap="sm" mb="md"><Title order={3} fz="lg">{title}</Title>{extra}</Group>
      {children}
    </Card>
  );
}

function Row({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return (
    <div className="set-row">
      <div>
        <Text fw={600}>{title}</Text>
        <Text size="sm" c="dimmed">{text}</Text>
      </div>
      {children}
    </div>
  );
}

export function SettingsPage({ go }: { go: (hash: string) => void }) {
  const saved = useSettings();
  const apply = useSetSettings();
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const [settings, setSettings] = useState(saved); // edited here, kept on “Save Changes”
  const [info, setInfo] = useState<SettingsInfo | null>(null);
  const [active, setActive] = useState('storage');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = JSON.stringify(settings) !== JSON.stringify(saved);

  const attempt = useCallback(async (work: () => Promise<unknown>) => {
    setError(null);
    try {
      await work();
    } catch (e) {
      setError((e as ApiError).message);
    }
  }, []);
  const load = useCallback(() => attempt(async () => setInfo(await settingsApi.get())), [attempt]);
  useEffect(() => { void load(); }, [load]);

  const store = (next: AppSettings) => attempt(async () => {
    const res = await settingsApi.save(next);
    apply(res.settings);
    setSettings(res.settings);
  });

  // leaving with unsaved changes asks first
  const unsaved = useRef<AppSettings | null>(null);
  unsaved.current = dirty ? settings : null;
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (unsaved.current) e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      const next = unsaved.current;
      if (next && window.confirm('Save your changes to the settings?')) {
        void settingsApi.save(next).then((res) => apply(res.settings)).catch((e) => window.alert((e as ApiError).message));
      }
    };
  }, [apply]);

  const change = (patch: Partial<AppSettings>) => setSettings((s) => ({ ...s, ...patch }));
  const bench = (patch: Partial<AppSettings['bench']>) => setSettings((s) => ({ ...s, bench: { ...s.bench, ...patch } }));
  // the menu follows the scroll; a clicked section stays lit until the user scrolls again
  const clicked = useRef(false);
  useEffect(() => {
    const line = 100; // just under the sticky header
    const follow = () => {
      if (clicked.current) return;
      const tops = SECTIONS.map((s) => document.getElementById(`set-${s.id}`)!.getBoundingClientRect().top);
      const left = document.documentElement.scrollHeight - window.innerHeight - window.scrollY;
      // the last sections may never reach the header, so the line moves down to meet them near the end
      const reach = line + Math.max(0, tops[tops.length - 1] - line - 2 * left);
      const passed = tops.filter((top) => top <= reach + 1).length;
      setActive(SECTIONS[Math.max(0, passed - 1)].id);
    };
    const release = () => { clicked.current = false; };
    const inputs = ['wheel', 'touchstart', 'pointerdown', 'keydown'];
    inputs.forEach((name) => window.addEventListener(name, release, { passive: true }));
    window.addEventListener('scroll', follow, { passive: true });
    return () => {
      inputs.forEach((name) => window.removeEventListener(name, release));
      window.removeEventListener('scroll', follow);
    };
  }, []);
  const show = (id: string) => {
    clicked.current = true;
    setActive(id);
    document.getElementById(`set-${id}`)?.scrollIntoView({ behavior: 'smooth' });
  };
  const current = SECTIONS.find((s) => s.id === active)!;

  return (
    <Shell
      tabs={<AppTabs current="settings" go={go} />}
      actions={<ConnectedPill />}
      primary={(
        <Button leftSection={<CheckIcon />} disabled={!dirty} loading={busy}
          onClick={async () => { setBusy(true); await store(settings); setBusy(false); }}>
          Save Changes
        </Button>
      )}
    >
      <div className="home page-enter">
        <div className="set-layout">
          <Card withBorder component="nav" className="set-menu" aria-label="Settings sections">
            <Text className="ev-label" mb={4}>Global settings</Text>
            {SECTIONS.map((s) => (
              <button key={s.id} type="button" aria-current={s === current ? 'true' : undefined} onClick={() => show(s.id)}>{s.icon} {s.label}</button>
            ))}
            {info && <div className="set-where">SQLite local database • {info.storage.database} • v{info.version}</div>}
          </Card>

          <div className="set-main">
            <div>
              <Title order={1}>Settings</Title>
              <Text c="dimmed" size="lg">Defaults for every project. Nothing changes until you save.</Text>
            </div>
            {error && <Alert color="red" withCloseButton onClose={() => setError(null)}>{error}</Alert>}

            <Section id="storage" title="Local Database" extra={info && <Badge size="lg" variant="light" radius="xl" tt="none" color="cyan">{size(info.storage.databaseBytes)}</Badge>}>
              {info && (
                <>
                  <div className="set-path">
                    <span>{info.storage.database}</span>
                    <CopyButton value={info.storage.database}>
                      {({ copied, copy }) => (
                        <ActionIcon variant="subtle" color={copied ? 'teal' : 'gray'} aria-label="Copy the path" onClick={copy}>
                          {copied ? <CheckIcon /> : <CopyIcon />}
                        </ActionIcon>
                      )}
                    </CopyButton>
                  </div>
                  <Text size="sm" c="dimmed" mt={6}>All saved work: {size(info.storage.dataBytes)}</Text>
                </>
              )}
              <Group justify="space-between" mt="md">
                <Button variant="default" leftSection={<DownloadIcon />} onClick={() => void attempt(() => settingsApi.backup())}>Backup / Export</Button>
                <Button variant="default" leftSection={<FolderIcon />} onClick={() => void attempt(() => settingsApi.openFolder())}>Open data folder</Button>
              </Group>
            </Section>

            <Section id="autosave" title="Auto-save & Cache">
              <Row title="Auto-save Drafts" text="Saves your edits as you make them. Off: a “Save draft” button appears in the workspace.">
                <Switch size="md" aria-label="Auto-save Drafts" checked={settings.autoSave} onChange={(e) => change({ autoSave: e.currentTarget.checked })} />
              </Row>
              <Row title="Codebase map cache" text={`Rebuilt the next time a map is made. Now: ${info ? size(info.storage.cacheBytes) : '…'}`}>
                <Button variant="default" onClick={() => void attempt(async () => { await settingsApi.clearCache(); await load(); })}>Clear cache</Button>
              </Row>
            </Section>

            <Section id="models" title="AI Models & Benchmark Defaults">
              <SimpleGrid cols={{ base: 1, sm: 3 }}>
                <ModelSelect label="Default Agent Model" value={settings.agentModel} onChange={(m) => change({ agentModel: m ?? '' })} />
                <Select label="Default Benchmark Repeats" description="Per question and side" data={['1', '3', '5'].map((v) => ({ value: v, label: v === '1' ? '1 repeat' : `${v} repeats` }))}
                  allowDeselect={false} value={String(settings.bench.repeats)} onChange={(v) => bench({ repeats: Number(v) })} />
                <NumberInput label="Monthly Budget Alert" description="Benchmark spending; 0 is off" prefix="$" decimalScale={2} min={0} max={100000}
                  value={settings.monthlyBudget} onChange={(v) => typeof v === 'number' && v >= 0 && change({ monthlyBudget: v })} />
                <Select label="Benchmark Model" description="Both sides" data={MODELS} allowDeselect={false} value={settings.bench.model} onChange={(v) => bench({ model: v as Model })} />
                <Select label="Judge Model" description="Grades answers" data={MODELS} allowDeselect={false} value={settings.bench.judgeModel} onChange={(v) => bench({ judgeModel: v as Model })} />
                <NumberInput label="Cost Cap per Run" description="The run stops here" prefix="$" min={0.01} max={10000} value={settings.bench.costCap}
                  onChange={(v) => typeof v === 'number' && v > 0 && v <= 10000 && bench({ costCap: v })} />
                <NumberInput label="Pass Threshold" description="Accuracy on test questions" suffix="%" min={0} max={100} value={settings.bench.threshold}
                  onChange={(v) => typeof v === 'number' && v >= 0 && v <= 100 && bench({ threshold: v })} />
              </SimpleGrid>
              <Text size="sm" c="dimmed" mt="md">
                Benchmarks use your Claude Code command and its sign-in, so no API key is kept here.{' '}
                {info && (info.claude ? `Found: ${info.claude}.` : 'The claude command was not found: benchmarks cannot run.')}
              </Text>
            </Section>

            <Section id="export" title="Default Export & Rules">
              <TextInput readOnly label="Export directory" value=".claude/" mb="xs" styles={{ input: { fontFamily: 'var(--mantine-font-family-monospace)' } }}
                description="Fixed by the tools that read it. Hermes uses AGENTS.md and .agents/." />
              <Row title="Use _merge/ on conflict" text="Existing project files are never overwritten. This is always on.">
                <Switch size="md" aria-label="Use _merge/ on conflict" checked disabled />
              </Row>
              <Row title="Add standard rules by default" text="Adds the scope, report and escalation rules to new custom agents.">
                <Switch size="md" aria-label="Add standard rules by default" checked={settings.coreRules} onChange={(e) => change({ coreRules: e.currentTarget.checked })} />
              </Row>
            </Section>

            <Section id="appearance" title="Appearance & Editor">
              <Stack>
                <Group justify="space-between">
                  <div>
                    <Text fw={600}>Theme</Text>
                    <Text size="sm" c="dimmed">Applies at once, in this browser.</Text>
                  </div>
                  <SegmentedControl data={[{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }, { value: 'auto', label: 'System' }]}
                    value={colorScheme} onChange={(v) => setColorScheme(v as 'dark' | 'light' | 'auto')} />
                </Group>
                <div>
                  <Text fw={600}>Markdown editor text size: {settings.editorFontSize}px</Text>
                  <Slider mt="xs" min={11} max={22} label={null} value={settings.editorFontSize} onChange={(v) => change({ editorFontSize: v })} thumbLabel="Editor text size" />
                </div>
              </Stack>
            </Section>

            <Section id="shortcuts" title="Shortcuts">
              {SHORTCUTS.map(([keys, what]) => (
                <Group key={keys} justify="space-between" mb="xs"><Text size="sm" c="dimmed">{what}</Text><Kbd>{keys}</Kbd></Group>
              ))}
            </Section>
          </div>
        </div>
        <PageFooter />
      </div>
    </Shell>
  );
}
