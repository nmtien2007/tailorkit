import { Switch } from '@mantine/core';

export function CoreRulesSwitch({ checked, onChange }: { checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <Switch
      className="if-rules"
      labelPosition="left"
      label="Add standard rules"
      description="Appends Tailorkit safety, scope & report rules to your instructions."
      checked={checked}
      onChange={(e) => onChange(e.currentTarget.checked)}
    />
  );
}
