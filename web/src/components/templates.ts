import { useEffect, useState } from 'react';
import { templatesApi } from '../api';
import type { Kind } from '../types';
import type { Template } from './MarkdownEditor';

export const OUTLINE: Record<Kind, string> = {
  agents: '## Role\nYou are …\nYour primary objective is …\n\n## Rules\n- Change only files inside {{write_scope}}.\n- …\n\n## Output format\n…\n',
  skills: '## Purpose\n…\n\n## Steps\n1. …\n2. …\n\n## Checks before finishing\n- …\n',
  commands: '## Goal\n…\n\n## Steps\n1. …\n2. …\n\n## Report\n…\n',
};

/** A blank outline, then the instructions of the items of the same kind, to start from. */
export function templatesFor(kind: Kind, bodies: Record<string, string>): Template[] {
  const existing = Object.entries(bodies)
    .filter(([key, body]) => key.startsWith(`${kind}:`) && body)
    .map(([key, body]) => ({ label: `Copy from ${key.slice(kind.length + 1)}`, body }));
  return [{ label: 'Basic outline', body: OUTLINE[kind] }, ...existing];
}

/** The item templates the user saved, of one kind, for the "Use template" menu. Read when the form opens. */
export function useSavedTemplates(kind: Kind, opened: boolean): Template[] {
  const [saved, setSaved] = useState<{ kind: Kind; label: string; body: string }[]>([]);
  useEffect(() => {
    if (!opened) return;
    templatesApi.list()
      .then((res) => setSaved(res.saved.filter((t) => t.type === 'item').flatMap((t) =>
        t.items.flatMap((e) => (e.item.body ? [{ kind: e.kind, label: `Saved: ${t.name}`, body: e.item.body }] : [])))))
      .catch(() => setSaved([])); // the other templates still work
  }, [opened]);
  return saved.filter((t) => t.kind === kind);
}
