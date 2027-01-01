import { Modal } from '@mantine/core';
import { useState } from 'react';
import type { Kind, Overrides, PlanItem, Preview } from '../types';
import { FlowEditor } from './FlowEditor';
import { SimulationStudio } from './SimulationStudio';
import { useHistory } from './useHistory';

const MODES = [['edit', 'Edit flow'], ['simulate', 'Simulate']] as const;

interface Props {
  preview: Preview;
  targets: string[];
  projectPath: string;
  projectName: string;
  tried: boolean;
  onSimulate: () => void;
  overrides: Overrides;
  onOverrides: (o: Overrides) => void;
  onAdd: () => void;
  onUpload: () => void;
  onEdit: (kind: Kind, item: PlanItem) => void;
  onClose: () => void;
}

/** One full-screen place to draw the flow and to play it. What has to survive switching between the two lives here. */
export function Studio({ targets, preview, projectPath, projectName, tried, onSimulate, overrides, onOverrides, onAdd, onUpload, onEdit, onClose }: Props) {
  const [mode, setMode] = useState<(typeof MODES)[number][0]>('edit');
  const [selected, setSelected] = useState<string | null>(null); // the box picked in the editor
  const [scenario, setScenario] = useState<string | null | undefined>(undefined); // undefined: not chosen yet; null: whole toolkit
  const [request, setRequest] = useState('');
  const history = useHistory(overrides, onOverrides);

  const show = (next: typeof mode) => {
    if (next === 'simulate') {
      if (selected && /^(command|agent):/.test(selected)) setScenario(selected); // play what was being drawn
      onSimulate();
    }
    setMode(next);
  };

  const modes = (
    <nav aria-label="Studio mode">
      {MODES.map(([value, label]) => (
        <button key={value} type="button" aria-current={mode === value ? 'page' : undefined} onClick={() => show(value)}>{label}</button>
      ))}
    </nav>
  );

  return (
    <Modal opened fullScreen withCloseButton={false} onClose={onClose} padding={0} closeOnEscape={false} transitionProps={{ duration: 0 }}>
      {mode === 'edit' ? (
        <FlowEditor
          targets={targets}
          modes={modes}
          preview={preview}
          projectPath={projectPath}
          history={history}
          selected={selected}
          onSelect={setSelected}
          tried={tried}
          onSimulate={() => show('simulate')}
          overrides={overrides}
          onOverrides={onOverrides}
          onAdd={onAdd}
          onUpload={onUpload}
          onEdit={onEdit}
          onClose={onClose}
        />
      ) : (
        <SimulationStudio
          modes={modes}
          preview={preview}
          projectPath={projectPath}
          projectName={projectName}
          scenario={scenario}
          onScenario={setScenario}
          request={request}
          onRequest={setRequest}
          onClose={onClose}
        />
      )}
    </Modal>
  );
}
