import type { Kind, OutFile } from './types';

export function itemFile(files: OutFile[], kind: Kind, name: string): OutFile | undefined {
  const paths =
    kind === 'agents'
      ? [`.claude/agents/${name}.md`, `.agents/skills/${name}/SKILL.md`]
      : [`.claude/skills/${name}/SKILL.md`, `.agents/skills/${name}/SKILL.md`];
  return files.find((f) => paths.includes(f.path));
}

/** Skills declared in an agent's `skills:` frontmatter list. */
export function declaredSkills(content: string): string[] {
  const frontmatter = /^---\n([\s\S]*?)\n---/.exec(content)?.[1] ?? '';
  const block = /^skills:\n((?:\s*- .*\n?)+)/m.exec(frontmatter)?.[1] ?? '';
  return block.split('\n').map((l) => l.replace(/^\s*- /, '').trim()).filter(Boolean);
}

export function preloadedBy(files: OutFile[], skill: string): string[] {
  return files
    .filter((f) => f.path.startsWith('.claude/agents/') && declaredSkills(f.content).includes(skill))
    .map((f) => f.path.slice('.claude/agents/'.length, -'.md'.length));
}
