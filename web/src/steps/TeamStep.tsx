import { Checkbox, Input, NumberInput, SegmentedControl, Stack, TagsInput, Text, Title } from '@mantine/core';
import type { Spec, Team } from '../types';

export function TeamStep({ spec, onChange }: { spec: Spec; onChange: (s: Spec) => void }) {
  const team = spec.team;
  const set = (patch: Partial<Team>) => onChange({ ...spec, team: { ...team, ...patch } });

  return (
    <Stack maw={640}>
      <Title order={2}>Team profile</Title>
      <NumberInput
        label="Team size"
        min={1}
        max={1000}
        allowDecimal={false}
        value={team.size}
        onChange={(v) => typeof v === 'number' && v >= 1 && v <= 1000 && set({ size: v })}
      />
      <TagsInput label="Roles" placeholder="backend, qa…" value={team.roles ?? []} onChange={(v) => set({ roles: [...new Set(v)] })} />
      <Checkbox label="The team has a QA role" checked={!!team.hasQaRole} onChange={(e) => set({ hasQaRole: e.currentTarget.checked })} />
      <Input.Wrapper label="Code review">
        <div>
          <SegmentedControl data={['none', 'optional', 'required']} value={team.review ?? 'optional'} onChange={(v) => set({ review: v as Team['review'] })} />
        </div>
      </Input.Wrapper>
      <Input.Wrapper label="How much automation do you want?">
        <div>
          <SegmentedControl
            data={[
              { value: 'ask-before-write', label: 'Ask before writing' },
              { value: 'ask-on-risk', label: 'Ask only on risk' },
            ]}
            value={team.autonomy ?? 'ask-before-write'}
            onChange={(v) => set({ autonomy: v as Team['autonomy'] })}
          />
        </div>
      </Input.Wrapper>
      <Text size="sm" c="dimmed">At every level, generated agents stop and ask you when they are unsure.</Text>
    </Stack>
  );
}
