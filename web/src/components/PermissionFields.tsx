import { Badge, Divider, MultiSelect, TagsInput, Text } from '@mantine/core';

// same rule as the Glob type in the ToolkitSpec schema: relative, no "..", no ":"
// eslint-disable-next-line no-control-regex -- control characters are rejected on purpose
export const GLOB = /^(?![/\\~])(?!.*(^|[/\\])\.\.([/\\]|$))[^\u0000-\u001f:]{1,300}$/;
const TOOLS = ['Read', 'Grep', 'Glob', 'Write', 'Edit', 'Bash'];

export const scopeError = (globs: string[]) =>
  globs.every((g) => GLOB.test(g)) ? null : 'Use paths relative to the project root, without “..” or “:”';

interface Props {
  tools: string[];
  writeScope: string[];
  onChange: (patch: { tools?: string[]; writeScope?: string[] }) => void;
}

/** What an agent may do. */
export function PermissionFields({ tools, writeScope, onChange }: Props) {
  return (
    <>
      <Divider />
      <Text fw={600} size="sm" c="dimmed">Permissions &amp; Scope</Text>
      <MultiSelect label="Tools" placeholder="+ Add" data={[...new Set([...TOOLS, ...tools])]} value={tools} onChange={(v) => onChange({ tools: v })} />
      <TagsInput
        label="Write scope (globs, empty = read-only)"
        placeholder={writeScope.length ? '' : 'src/payment/**'}
        value={writeScope}
        error={scopeError(writeScope)}
        rightSection={<Badge variant="light" color="cyan" size="sm" tt="none">Glob</Badge>}
        rightSectionWidth={56}
        onChange={(v) => onChange({ writeScope: v })}
      />
    </>
  );
}
