/** Changes the user makes on top of the planner's proposal. Pure functions: they return new overrides. */
import { KINDS, type Hook, type ItemEdit, type Kind, type McpServer, type Overrides, type Plan, type PlanItem, type TemplateItem, type Upload } from './types';

/** The on/off record of an item. It must not carry a copy of the edits, or resetting them would have no effect. */
function record(item: PlanItem, status: PlanItem['status']): PlanItem {
  const bare = { ...item, status };
  delete bare.edited;
  delete bare.body;
  delete bare.uses;
  return bare;
}

/** Switch an item on or off. */
export function setStatus(overrides: Overrides, kind: Kind, item: PlanItem, on: boolean): Overrides {
  const status = on ? ('active' as const) : ('disabled' as const);
  if (item.origin === 'custom') {
    const next = overrides.custom[kind].map((i) => (i.name === item.name ? { ...i, status } : i));
    return { ...overrides, custom: { ...overrides.custom, [kind]: next } };
  }
  const rest = overrides.disabled[kind].filter((i) => i.name !== item.name);
  return { ...overrides, disabled: { ...overrides.disabled, [kind]: [...rest, record(item, status)] } };
}

/** `null` goes back to the suggestion. A field set to `undefined` goes back to it on its own. */
export function saveEdit(overrides: Overrides, kind: Kind, item: PlanItem, edit: ItemEdit | null): Overrides {
  const clean = <T extends object>(value: T) => Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
  if (item.origin === 'custom') {
    const next = overrides.custom[kind].map((i) => (i.name === item.name ? clean({ ...i, ...edit }) : i));
    return { ...overrides, custom: { ...overrides.custom, [kind]: next } };
  }
  const { [item.name]: previous, ...rest } = overrides.edited[kind];
  const merged: ItemEdit = clean({ ...previous, ...edit });
  const changed = edit !== null && Object.keys(merged).some((k) => k !== 'origin');
  // the planner needs to know these belong to the user's own file, which it reads again from the project
  if (item.origin === 'imported') merged.origin = 'imported';
  // an edit keeps the item on or off as it is now
  const others = overrides.disabled[kind].filter((i) => i.name !== item.name);
  return {
    ...overrides,
    edited: { ...overrides.edited, [kind]: changed ? { ...rest, [item.name]: merged } : rest },
    disabled: { ...overrides.disabled, [kind]: [...others, record(item, item.status)] },
  };
}

/** Agents have their own names; skills and commands share theirs. */
export const sameName = (a: { kind: Kind; name: string }, b: { kind: Kind; name: string }) =>
  a.name === b.name && (a.kind === 'agents') === (b.kind === 'agents');

export const uploadKind = (u: Upload) => `${u.kind}s` as Kind;

/** Forget everything set for an item, so that what takes its name starts clean. */
function forget(overrides: Overrides, taken: { kind: Kind; name: string }): Overrides {
  const next: Overrides = {
    ...overrides,
    disabled: { ...overrides.disabled }, custom: { ...overrides.custom }, edited: { ...overrides.edited }, deleted: { ...overrides.deleted },
    uploads: overrides.uploads.filter((u) => !sameName({ kind: uploadKind(u), name: u.name }, taken)),
  };
  for (const kind of KINDS) {
    if (!sameName({ kind, name: taken.name }, taken)) continue;
    next.disabled[kind] = next.disabled[kind].filter((i) => i.name !== taken.name);
    next.custom[kind] = next.custom[kind].filter((i) => i.name !== taken.name);
    next.deleted[kind] = next.deleted[kind].filter((n) => n !== taken.name);
    next.edited[kind] = Object.fromEntries(Object.entries(next.edited[kind]).filter(([n]) => n !== taken.name));
  }
  return next;
}

/** Put uploaded items in the flow. With `replace`, everything else is taken out of it (not deleted). */
export function applyUpload(overrides: Overrides, plan: Plan, uploads: Upload[], replace: boolean): Overrides {
  let next = uploads.reduce((acc, u) => forget(acc, { kind: uploadKind(u), name: u.name }), overrides);
  next = { ...next, uploads: [...next.uploads, ...uploads] };
  if (!replace) return next;
  for (const kind of KINDS) {
    for (const item of plan[kind]) {
      const taken = uploads.some((u) => sameName({ kind: uploadKind(u), name: u.name }, { kind, name: item.name }));
      if (!taken && item.status === 'active') next = setStatus(next, kind, item, false);
    }
  }
  return next;
}

/** Arrows and on/off back to how they started. Items the user added and text they rewrote are kept. */
export function revertFlow(overrides: Overrides): Overrides {
  // uploaded files are the user's own work, like added items: they stay
  const next: Overrides = { ...overrides, edited: { ...overrides.edited }, disabled: { ...overrides.disabled }, custom: { ...overrides.custom } };
  for (const kind of KINDS) {
    next.edited[kind] = Object.fromEntries(
      Object.entries(overrides.edited[kind]).flatMap(([name, edit]) => {
        const rest = { ...edit };
        delete rest.uses;
        return Object.keys(rest).some((k) => k !== 'origin') ? [[name, rest]] : [];
      }),
    );
    // deleted items stay deleted; rewritten ones keep their record, switched on again
    next.disabled[kind] = overrides.disabled[kind].flatMap((i) => {
      if (overrides.deleted[kind].includes(i.name)) return [i];
      return i.name in next.edited[kind] ? [{ ...i, status: 'active' as const }] : [];
    });
    next.custom[kind] = overrides.custom[kind].map((i) => {
      const item = { ...i, status: 'active' as const };
      delete item.uses;
      return item;
    });
  }
  return next;
}

/** Links the user has set for an item, readable before the preview has caught up. */
export function pendingUses(overrides: Overrides, kind: Kind, name: string): string[] | undefined {
  const custom = overrides.custom[kind].find((i) => i.name === name);
  return custom ? custom.uses : overrides.edited[kind][name]?.uses;
}

/**
 * Put a template's items in the toolkit. A suggested item of the same name takes the template's version; the user's own
 * items are never replaced.
 */
export function applyTemplate(overrides: Overrides, plan: Plan, items: TemplateItem[]) {
  let next = overrides;
  const added: string[] = [];
  const replaced: string[] = [];
  const skipped: string[] = [];
  for (const { kind, item } of items) {
    const clash = KINDS.flatMap((k) => plan[k].map((i) => ({ kind: k, name: i.name, item: i })))
      .find((other) => sameName(other, { kind, name: item.name }));
    const taken = clash ?? (next.custom[kind].some((i) => i.name === item.name) ? true : undefined);
    if (!taken) {
      next = { ...next, custom: { ...next.custom, [kind]: [...next.custom[kind], { ...item, origin: 'custom', status: 'active' }] } };
      added.push(item.name);
    } else if (clash && clash.kind === kind && clash.item.origin === 'template') {
      const { description, whenToUse, body, tools, writeScope, uses } = item;
      const change = Object.fromEntries(Object.entries({ description, whenToUse, body, tools, writeScope, uses }).filter(([, v]) => v !== undefined));
      next = saveEdit(next, kind, { ...clash.item, status: 'active' }, change);
      next = { ...next, deleted: { ...next.deleted, [kind]: next.deleted[kind].filter((n) => n !== item.name) } };
      replaced.push(item.name);
    } else skipped.push(item.name);
  }
  return { overrides: next, added, replaced, skipped };
}

export function freeName(name: string, taken: string[]) {
  let next = name;
  for (let n = 2; taken.includes(next); n += 1) next = `${name.slice(0, 60)}-${n}`;
  return next;
}

/** Uploaded hooks and servers run commands, so they come in switched off. A server of the same name is replaced. */
export function addExtensions(overrides: Overrides, hooks: Hook[], servers: McpServer[]): Overrides {
  const added = hooks.reduce<Hook[]>((all, h) => [...all, { ...h, name: freeName(h.name, all.map((o) => o.name)), status: 'disabled' }], overrides.hooks);
  const names = servers.map((s) => s.name);
  return { ...overrides, hooks: added, mcp: [...overrides.mcp.filter((s) => !names.includes(s.name)), ...servers.map((s) => ({ ...s, status: 'disabled' as const }))] };
}
