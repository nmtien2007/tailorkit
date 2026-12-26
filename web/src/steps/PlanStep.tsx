import { Alert, Badge, Button, Card, Group, Modal, SegmentedControl, Stack, Switch, Table, Tabs, Text, Title, Checkbox } from '@mantine/core';
import { useState } from 'react';
import { CustomItemModal } from '../components/CustomItemModal';
import { EditItemModal } from '../components/EditItemModal';
import { IssueList } from '../components/IssueList';
import { SimulationStudio } from '../studio/SimulationStudio';
import { itemFile, preloadedBy } from '../toolkitFiles';
import { KINDS, type ItemEdit, type Kind, type Overrides, type PlanItem, type Spec } from '../types';
import type { Toolkit } from '../useToolkit';

interface Props {
  toolkit: Toolkit;
  spec: Spec;
  onSpec: (s: Spec) => void;
  overrides: Overrides;
  onOverrides: (o: Overrides) => void;
}

interface Pending {
  kind: Kind;
  item: PlanItem;
  users: string[];
  action: 'disable' | 'delete';
}

export function PlanStep({ toolkit, spec, onSpec, overrides, onOverrides }: Props) {
  const [adding, setAdding] = useState(false);
  const [simulating, setSimulating] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [editing, setEditing] = useState<{ kind: Kind; item: PlanItem } | null>(null);
  const preview = toolkit.preview;

  const apply = (kind: Kind, item: PlanItem, on: boolean) => {
    const status = on ? ('active' as const) : ('disabled' as const);
    if (item.origin !== 'custom') {
      const rest = overrides.disabled[kind].filter((i) => i.name !== item.name);
      onOverrides({ ...overrides, disabled: { ...overrides.disabled, [kind]: [...rest, { ...item, status }] } });
    } else {
      const next = overrides.custom[kind].map((i) => (i.name === item.name ? { ...i, status } : i));
      onOverrides({ ...overrides, custom: { ...overrides.custom, [kind]: next } });
    }
  };

  const toggle = (kind: Kind, item: PlanItem, on: boolean) => {
    // never leave a broken reference silently: let the user decide
    const users = !on && kind !== 'agents' && preview ? preloadedBy(preview.files, item.name) : [];
    if (users.length) setPending({ kind, item, users, action: 'disable' });
    else apply(kind, item, on);
  };

  // a custom item is gone for good; a suggested one stays out of the toolkit and can be restored
  const destroy = (kind: Kind, item: PlanItem) => {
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
    if (users.length || item.origin === 'custom') setPending({ kind, item, users, action: 'delete' });
    else destroy(kind, item);
  };

  const restore = (kind: Kind, name: string) =>
    onOverrides({
      ...overrides,
      disabled: { ...overrides.disabled, [kind]: overrides.disabled[kind].filter((i) => i.name !== name) },
      deleted: { ...overrides.deleted, [kind]: overrides.deleted[kind].filter((n) => n !== name) },
    });

  /** `null` goes back to the suggestion. */
  const saveEdit = (kind: Kind, item: PlanItem, edit: ItemEdit | null) => {
    if (item.origin === 'custom') {
      const next = overrides.custom[kind].map((i) => (i.name === item.name ? { ...i, ...edit } : i));
      onOverrides({ ...overrides, custom: { ...overrides.custom, [kind]: next } });
      return;
    }
    const { [item.name]: previous, ...rest } = overrides.edited[kind];
    const merged = { ...previous, ...edit };
    if (merged.body === undefined) delete merged.body;
    // the planner needs to know these belong to the user's own file, which it reads again from the project
    if (item.origin === 'imported') Object.assign(merged, { origin: 'imported', description: merged.description ?? item.description, whenToUse: merged.whenToUse ?? item.whenToUse });
    const keep = edit && Object.keys(merged).length;
    // an edit keeps the item on or off as it is now
    const others = overrides.disabled[kind].filter((i) => i.name !== item.name);
    onOverrides({
      ...overrides,
      edited: { ...overrides.edited, [kind]: keep ? { ...rest, [item.name]: merged } : rest },
      disabled: { ...overrides.disabled, [kind]: [...others, { ...item, status: item.status }] },
    });
  };

  const takenNames = preview ? KINDS.flatMap((k) => preview.plan[k].map((i) => i.name)) : [];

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
      {preview?.notes.map((n) => <Alert key={n} color="blue">{n}</Alert>)}
      {preview?.warnings.map((w) => <Alert key={w} color="yellow">{w}</Alert>)}

      {preview && (
        <Tabs defaultValue="list" keepMounted={false}>
          <Tabs.List mb="md">
            <Tabs.Tab value="list">Items</Tabs.Tab>
            <Tabs.Tab value="flow">Flow and simulation</Tabs.Tab>
          </Tabs.List>

          <Tabs.Panel value="list">
            <Stack>
              <Group justify="space-between">
                <Text size="sm" c="dimmed">
                  A typical handoff round costs about {preview.estimates.handoff_round ?? 0} tokens.
                </Text>
                <Button variant="light" onClick={() => setAdding(true)}>Add custom item</Button>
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
                              {item.origin !== 'template' && <Badge size="xs">{item.origin === 'imported' ? 'yours' : item.origin}</Badge>}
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
                          <Table.Td w={110} ta="right">
                            <Text size="xs" c="dimmed">{itemFile(preview.files, kind, item.name)?.tokens ?? 0} tokens</Text>
                            <Button size="compact-xs" variant="subtle" aria-label={`Edit ${item.name}`} onClick={() => setEditing({ kind, item })}>Edit</Button>
                            {item.origin !== 'imported' && (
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

          <Tabs.Panel value="flow">
            <Stack align="flex-start">
              <Text size="sm" c="dimmed">
                Play a command or a request step by step: who is called, what is passed on and which files are loaded. It is derived from the
                configuration; no agents are run.
              </Text>
              <Button size="md" onClick={() => setSimulating(true)}>Open the simulation studio →</Button>
            </Stack>
            {simulating && <SimulationStudio preview={preview} projectName={spec.project.name ?? 'project'} onClose={() => setSimulating(false)} />}
          </Tabs.Panel>
        </Tabs>
      )}

      <CustomItemModal
        opened={adding}
        onClose={() => setAdding(false)}
        taken={takenNames}
        onAdd={(kind, item) => onOverrides({ ...overrides, custom: { ...overrides.custom, [kind]: [...overrides.custom[kind], item] } })}
      />

      {editing && preview && (
        <EditItemModal
          kind={editing.kind}
          item={editing.item}
          suggested={preview.bodies[`${editing.kind}:${editing.item.name}`] ?? ''}
          onClose={() => setEditing(null)}
          onSave={(edit) => saveEdit(editing.kind, editing.item, edit)}
        />
      )}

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
