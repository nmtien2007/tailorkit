import { Alert, Badge, Button, Card, Group, Modal, SegmentedControl, Stack, Switch, Table, Tabs, Text, Title, Checkbox } from '@mantine/core';
import { useEffect, useState } from 'react';
import { ApiError, templatesApi } from '../api';
import { Extensions } from '../components/Extensions';
import { addedNames, templateName, withTemplate } from '../components/extensionTemplates';
import { chosenExtension, forgetExtension } from '../components/pendingTemplate';
import { FlowTemplates } from '../components/FlowTemplates';
import { flowItems, templateItem } from '../components/saveTemplate';
import { ItemModals } from '../components/ItemModals';
import { IssueList } from '../components/IssueList';
import { setStatus, uploadKind } from '../overrides';
import { Studio } from '../studio/Studio';
import { itemFile, preloadedBy } from '../toolkitFiles';
import { KINDS, type Kind, type Overrides, type PlanItem, type SavedTemplate, type Spec } from '../types';
import type { Toolkit } from '../useToolkit';

interface Props {
  toolkit: Toolkit;
  spec: Spec;
  onSpec: (s: Spec) => void;
  overrides: Overrides;
  onOverrides: (o: Overrides) => void;
  beforeReplace: () => Promise<boolean>; // false: the current work could not be kept, so nothing is replaced
}

interface Pending {
  kind: Kind;
  item: PlanItem;
  users: string[];
  action: 'disable' | 'delete';
}

export function PlanStep({ toolkit, spec, onSpec, overrides, onOverrides, beforeReplace }: Props) {
  const [adding, setAdding] = useState(false);
  const [studio, setStudio] = useState(false);
  const [tried, setTried] = useState(false); // the simulation has been played at least once
  const [uploading, setUploading] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [editing, setEditing] = useState<{ kind: Kind; item: PlanItem } | null>(null);
  const preview = toolkit.preview;
  const [message, setMessage] = useState<{ color: string; text: string } | null>(null);

  // a hook or server chosen on the Templates page comes in switched off, and its tab is opened
  const [chosen] = useState(chosenExtension);
  useEffect(() => {
    forgetExtension();
    if (!chosen) return;
    const name = templateName(chosen);
    const there = addedNames(overrides).includes(name);
    if (!there) onOverrides(withTemplate(overrides, chosen));
    setMessage({ color: 'teal', text: there ? `This project already has “${name}”.` : `“${chosen.title}” added, switched off.` });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for what was chosen before this step opened
  }, []);

  /** Keeps items for other projects, under a name the user gives. */
  const keep = async (type: SavedTemplate['type'], suggestion: string, items: Parameters<typeof templatesApi.save>[2]) => {
    const name = window.prompt(`Save this ${{ flow: 'flow', item: 'item', hook: 'hook', mcp: 'MCP server' }[type]} as a template named`, suggestion)?.trim();
    if (!name) return;
    try {
      await templatesApi.save(type, name, items);
      setMessage({ color: 'teal', text: `Saved “${name}” to your templates.` });
    } catch (e) {
      setMessage({ color: 'red', text: (e as ApiError).message });
    }
  };

  const apply = (kind: Kind, item: PlanItem, on: boolean) => onOverrides(setStatus(overrides, kind, item, on));

  const toggle = (kind: Kind, item: PlanItem, on: boolean) => {
    // never leave a broken reference silently: let the user decide
    const users = !on && kind !== 'agents' && preview ? preloadedBy(preview.files, item.name) : [];
    if (users.length) setPending({ kind, item, users, action: 'disable' });
    else apply(kind, item, on);
  };

  const isUploaded = (kind: Kind, name: string) => overrides.uploads.some((u) => uploadKind(u) === kind && u.name === name);

  // a custom or uploaded item is gone for good; a suggested one stays out of the toolkit and can be restored
  const destroy = (kind: Kind, item: PlanItem) => {
    if (isUploaded(kind, item.name)) {
      const edited = Object.fromEntries(Object.entries(overrides.edited[kind]).filter(([name]) => name !== item.name));
      onOverrides({
        ...overrides,
        uploads: overrides.uploads.filter((u) => uploadKind(u) !== kind || u.name !== item.name),
        edited: { ...overrides.edited, [kind]: edited },
        disabled: { ...overrides.disabled, [kind]: overrides.disabled[kind].filter((i) => i.name !== item.name) },
      });
      return;
    }
    if (item.origin === 'custom') {
      onOverrides({ ...overrides, custom: { ...overrides.custom, [kind]: overrides.custom[kind].filter((i) => i.name !== item.name) } });
      return;
    }
    const rest = overrides.disabled[kind].filter((i) => i.name !== item.name);
    onOverrides({
      ...overrides,
      disabled: { ...overrides.disabled, [kind]: [...rest, { ...item, status: 'disabled' }] },
      deleted: { ...overrides.deleted, [kind]: [...overrides.deleted[kind], item.name] },
    });
  };

  const askDelete = (kind: Kind, item: PlanItem) => {
    const users = kind !== 'agents' && preview ? preloadedBy(preview.files, item.name) : [];
    if (users.length || item.origin === 'custom' || isUploaded(kind, item.name)) setPending({ kind, item, users, action: 'delete' });
    else destroy(kind, item);
  };

  const restore = (kind: Kind, name: string) =>
    onOverrides({
      ...overrides,
      disabled: { ...overrides.disabled, [kind]: overrides.disabled[kind].filter((i) => i.name !== name) },
      deleted: { ...overrides.deleted, [kind]: overrides.deleted[kind].filter((n) => n !== name) },
    });

  const activeNames = (kind: Kind) => preview?.plan[kind].filter((i) => i.status === 'active' && !overrides.deleted[kind].includes(i.name)).map((i) => i.name) ?? [];

  return (
    <Stack>
      <Title order={2}>Plan</Title>
      {toolkit.preview && <IssueList issues={toolkit.preview.issues} />}

      <Checkbox.Group
        label="Targets"
        description="The AI coding tool the toolkit is generated for. You can pick both."
        value={spec.targets}
        onChange={(v) => v.length && onSpec({ ...spec, targets: v })}
      >
        <Stack gap="sm" mt="xs">
          <Checkbox
            value="claude-code"
            label="Claude Code"
            description="Anthropic's coding agent. Creates CLAUDE.md, subagents in .claude/agents/, skills and commands in .claude/skills/, and architecture rules in .claude/rules/ once you confirm the architecture. Tool limits and manual-only commands are enforced."
          />
          <Checkbox
            value="hermes"
            label="Hermes (optional)"
            description="Nous Research's open-source Hermes Agent. Creates AGENTS.md and skills in .agents/skills/ (agents and commands become skills too). Read-only roles, write limits and manual-only commands are only instructions, not enforced. Not yet tested on a real Hermes install."
          />
          <Checkbox value="copilot" label="GitHub Copilot (not available yet)" disabled />
        </Stack>
      </Checkbox.Group>
      <Group>
        <Text fw={500} size="sm">Orchestrator</Text>
        <SegmentedControl
          data={['auto', 'on', 'off']}
          value={spec.options.orchestrator}
          onChange={(v) => onSpec({ ...spec, options: { ...spec.options, orchestrator: v as Spec['options']['orchestrator'] } })}
        />
        {preview && <Text size="sm" c="dimmed">{preview.plan.orchestrator.reason}</Text>}
      </Group>

      {preview?.ownSetup && (
        <Alert color="blue">
          This project has its own agents, skills and commands, so they are used as they are. Tailorkit's items are listed switched off: turn on the
          ones you want to add.
        </Alert>
      )}
      {message && <Alert color={message.color} withCloseButton onClose={() => setMessage(null)}>{message.text}</Alert>}
      {preview?.notes.map((n) => <Alert key={n} color="blue">{n}</Alert>)}
      {preview?.warnings.map((w) => <Alert key={w} color="yellow">{w}</Alert>)}

      {preview && (
        <Tabs defaultValue={chosen ? 'extensions' : 'list'} keepMounted={false}>
          <Tabs.List mb="md">
            <Tabs.Tab value="list">Items</Tabs.Tab>
            <Tabs.Tab value="extensions">Hooks & MCP</Tabs.Tab>
            <Tabs.Tab value="flow">Flow and simulation</Tabs.Tab>
          </Tabs.List>

          <Tabs.Panel value="list">
            <Stack>
              <Group justify="space-between">
                <Text size="sm" c="dimmed">
                  A typical handoff round costs about {preview.estimates.handoff_round ?? 0} tokens.
                </Text>
                <Group gap="xs">
                  <FlowTemplates
                    plan={preview.plan}
                    overrides={overrides}
                    onApply={(next, text) => {
                      onOverrides(next);
                      setMessage({ color: 'teal', text });
                    }}
                  />
                  <Button variant="default" onClick={() => void keep('flow', `${spec.project.name ?? 'My'} flow`, flowItems(preview, overrides))}>Save flow as template</Button>
                  <Button variant="light" onClick={() => setUploading(true)}>Upload</Button>
                  <Button variant="light" onClick={() => setAdding(true)}>Add custom item</Button>
                </Group>
              </Group>
              {KINDS.map((kind) => (
                <Card key={kind} withBorder>
                  <Text fw={600} tt="capitalize" mb="xs">{kind} ({preview.plan[kind].filter((i) => i.status === 'active').length})</Text>
                  <Table fz="sm" verticalSpacing="xs">
                    <Table.Tbody>
                      {preview.plan[kind].filter((i) => !overrides.deleted[kind].includes(i.name)).map((item) => (
                        <Table.Tr key={item.name} opacity={item.status === 'active' ? 1 : 0.55}>
                          <Table.Td w={56}>
                            <Switch aria-label={`Include ${item.name}`} checked={item.status === 'active'} onChange={(e) => toggle(kind, item, e.currentTarget.checked)} />
                          </Table.Td>
                          <Table.Td w={260}>
                            <Group gap={6}>
                              <Text size="sm" fw={500}>{kind === 'commands' ? `/${item.name}` : item.name}</Text>
                              {item.origin !== 'template' && <Badge size="xs">{isUploaded(kind, item.name) ? 'uploaded' : item.origin === 'imported' ? 'yours' : item.origin}</Badge>}
                              {item.edited && <Badge size="xs" color="grape">edited</Badge>}
                            </Group>
                          </Table.Td>
                          <Table.Td>
                            <Text size="sm">{item.description}</Text>
                            <Text size="xs" c="dimmed">
                              {[item.reason, item.tools && `tools: ${item.tools.join(', ')}`, item.writeScope?.length && `writes: ${item.writeScope.join(', ')}`]
                                .filter(Boolean)
                                .join(' · ')}
                            </Text>
                          </Table.Td>
                          <Table.Td w={170} ta="right">
                            <Text size="xs" c="dimmed">{itemFile(preview.files, kind, item.name)?.tokens ?? 0} tokens</Text>
                            <Button size="compact-xs" variant="subtle" color="gray" aria-label={`Save ${item.name} as template`} onClick={() => void keep('item', item.name, [templateItem(preview, kind, item)])}>Save</Button>
                            <Button size="compact-xs" variant="subtle" aria-label={`Edit ${item.name}`} onClick={() => setEditing({ kind, item })}>Edit</Button>
                            {(item.origin !== 'imported' || isUploaded(kind, item.name)) && (
                              <Button size="compact-xs" variant="subtle" color="red" aria-label={`Delete ${item.name}`} onClick={() => askDelete(kind, item)}>Delete</Button>
                            )}
                          </Table.Td>
                        </Table.Tr>
                      ))}
                    </Table.Tbody>
                  </Table>
                  {overrides.deleted[kind].length > 0 && (
                    <Group gap="xs" mt="xs">
                      <Text size="xs" c="dimmed">Deleted:</Text>
                      {overrides.deleted[kind].map((name) => (
                        <Button key={name} size="compact-xs" variant="default" aria-label={`Restore ${name}`} onClick={() => restore(kind, name)}>
                          Restore {kind === 'commands' ? `/${name}` : name}
                        </Button>
                      ))}
                    </Group>
                  )}
                </Card>
              ))}
            </Stack>
          </Tabs.Panel>

          <Tabs.Panel value="extensions">
            <Extensions
              overrides={overrides}
              onOverrides={onOverrides}
              agents={activeNames('agents')}
              projectPath={spec.project.path}
              autonomy={spec.team.autonomy}
              targets={spec.targets}
              onKeep={(type, name, value) => void keep(type, name, [value])}
              onUpload={() => setUploading(true)}
            />
          </Tabs.Panel>

          <Tabs.Panel value="flow">
            <Stack align="flex-start">
              <Text size="sm" c="dimmed">
                Draw who uses what, then play a command or a request step by step. The arrows are written into the files you export; the
                simulation is derived from them and runs no agents.
              </Text>
              <Button size="md" onClick={() => setStudio(true)}>Open the studio →</Button>
            </Stack>
            {studio && (
              <Studio
                preview={preview}
                targets={spec.targets}
                projectPath={spec.project.path}
                projectName={spec.project.name ?? 'project'}
                tried={tried}
                onSimulate={() => setTried(true)}
                overrides={overrides}
                onOverrides={onOverrides}
                onAdd={() => setAdding(true)}
                onUpload={() => setUploading(true)}
                onEdit={(kind, item) => setEditing({ kind, item })}
                onClose={() => setStudio(false)}
              />
            )}
          </Tabs.Panel>
        </Tabs>
      )}

      <ItemModals
        preview={preview}
        spec={spec}
        overrides={overrides}
        onOverrides={onOverrides}
        beforeReplace={beforeReplace}
        adding={adding}
        uploading={uploading}
        editing={editing}
        onAdded={() => setAdding(false)}
        onUploaded={() => setUploading(false)}
        onEdited={() => setEditing(null)}
      />

      <Modal opened={!!pending} onClose={() => setPending(null)} title={`${pending?.action === 'delete' ? 'Delete' : 'Disable'} ${pending?.item.name}?`}>
        {!!pending?.users.length && (
          <Text size="sm">
            It is preloaded by: <b>{pending.users.join(', ')}</b>. Those agents will be generated without it.
          </Text>
        )}
        {pending?.action === 'delete' && pending.item.origin === 'custom' && <Text size="sm">You added this item. Deleting it cannot be undone.</Text>}
        <Group justify="flex-end" mt="md">
          <Button onClick={() => setPending(null)}>Keep it</Button>
          <Button
            variant="default"
            onClick={() => {
              if (pending?.action === 'delete') destroy(pending.kind, pending.item);
              else if (pending) apply(pending.kind, pending.item, false);
              setPending(null);
            }}
          >
            {pending?.action === 'delete' ? 'Delete' : 'Disable anyway'}
          </Button>
        </Group>
      </Modal>
    </Stack>
  );
}
