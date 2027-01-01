import { Select } from '@mantine/core';
import type { PlanItem } from '../types';

export const MODELS = ['haiku', 'sonnet', 'opus'];

interface Props { value: PlanItem['model']; onChange: (model: PlanItem['model']) => void; label?: string }

export function ModelSelect({ value, onChange, label = 'Model' }: Props) {
  return (
    <Select
      label={label}
      description="Claude Code only"
      allowDeselect={false}
      comboboxProps={{ zIndex: 400 }}
      data={[{ value: '', label: "Same as the session" }, ...MODELS.map((m) => ({ value: m, label: m }))]}
      value={value ?? ''}
      onChange={(v) => onChange((v ?? '') as PlanItem['model'])}
    />
  );
}
