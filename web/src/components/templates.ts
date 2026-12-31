import type { Kind } from '../types';
import type { Template } from './MarkdownEditor';

const OUTLINE: Record<Kind, string> = {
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
