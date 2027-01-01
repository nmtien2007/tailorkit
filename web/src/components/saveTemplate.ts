/** Turn items of a project's toolkit into template items, which stand on their own in another project. */
import { statedLinks } from '../flow';
import { itemFile } from '../toolkitFiles';
import { KINDS, type Kind, type Overrides, type PlanItem, type Preview, type TemplateItem } from '../types';

export function templateItem(preview: Preview, kind: Kind, item: PlanItem): TemplateItem {
  // the user's text, else the suggested one, else their own file without its front matter
  const body = item.body ?? preview.bodies[`${kind}:${item.name}`]
    ?? itemFile(preview.files, kind, item.name)?.content.replace(/^---\n[\s\S]*?\n---\n/, '');
  const uses = item.uses ?? (kind === 'skills' ? undefined : statedLinks(preview, kind, item.name) ?? undefined);
  const description = (item.description || item.name).slice(0, 300);
  return {
    kind,
    item: {
      name: item.name,
      origin: 'custom',
      status: 'active',
      description,
      whenToUse: (item.whenToUse || description).slice(0, 300),
      ...(body?.trim() && { body: body.slice(0, 20000) }),
      ...(uses?.length && { uses }),
      ...(kind === 'agents' && { tools: item.tools ?? ['Read', 'Grep', 'Glob'], writeScope: item.writeScope ?? [] }),
      ...(kind === 'agents' && item.coreRules === false && { coreRules: false }),
      ...(item.model && { model: item.model }),
      ...(kind === 'commands' && { manualOnly: true }),
    },
  };
}

/** Everything switched on, with its links. */
export const flowItems = (preview: Preview, overrides: Overrides): TemplateItem[] =>
  KINDS.flatMap((kind) => preview.plan[kind]
    .filter((i) => i.status === 'active' && !overrides.deleted[kind].includes(i.name))
    .map((i) => templateItem(preview, kind, i)));
