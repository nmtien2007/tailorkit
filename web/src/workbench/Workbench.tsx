import { Modal, Select } from '@mantine/core';
import { useState } from 'react';
import { ServiceGraph } from '../components/ServiceGraph';
import type { CodeMap } from '../types';
import { CallView } from './CallView';
import { DependencyView } from './DependencyView';

type Mode = 'system' | 'files' | 'calls';

interface Props {
  map: CodeMap;
  project: string;
  projectName: string;
  onClose: () => void;
}

/** The full-screen explorer: system (services and queues), file dependencies, function calls. */
export function Workbench({ map, project, projectName, onClose }: Props) {
  const services = map.services.length > 0;
  const system = services || map.channels.length > 0; // a single app with queues has a system view too
  const [mode, setMode] = useState<Mode>(services ? 'system' : 'files');
  const [folder, setFolder] = useState<string | null>(null); // where the dependency view should open
  const [selected, setSelected] = useState<string | null>(null);
  const callFile = selected ?? map.entryPoints[0] ?? map.hotspots[0] ?? map.nodes[0]?.id;
  const modes: [Mode, string][] = [...(system ? [['system', 'System'] as [Mode, string]] : []), ['files', 'Dependencies'], ['calls', 'Call graph']];

  return (
    <Modal opened fullScreen withCloseButton={false} onClose={onClose} padding={0} closeOnEscape={false} transitionProps={{ duration: 0 }}>
      <div className="wb">
        <header className="wb-top">
          <div className="brand-mark">T</div>
          <b>Tailorkit Atlas</b>
          <span className="ev-chip">workspace / {projectName}</span>
          <nav>
            {modes.map(([value, label]) => (
              <button key={value} type="button" aria-current={mode === value ? 'page' : undefined} onClick={() => setMode(value)}>{label}</button>
            ))}
          </nav>
          <Select
            w={420} size="sm" searchable limit={30} placeholder="Search files..." aria-label="Search files" data={map.nodes.map((n) => n.id)} value={selected}
            onChange={(f) => { setSelected(f); if (mode === 'system') setMode('files'); }}
          />
          <div className="wb-grow" />
          <button type="button" className="wb-btn" onClick={onClose}>✕ Back to wizard</button>
        </header>
        {mode === 'files' && (
          <DependencyView key={selected ? 'picked' : 'all'} map={map} project={project} projectName={projectName} selected={selected} folder={folder} onSelect={setSelected}
            onCalls={(f) => { setSelected(f); setMode('calls'); }} />
        )}
        {mode === 'calls' && callFile && <CallView map={map} project={project} projectName={projectName} file={callFile} onFile={setSelected} />}
        {mode === 'system' && <div className="wb-system"><ServiceGraph
              map={map}
              onOpen={(name) => {
                setFolder((services ? map.services.find((s) => s.name === name)?.root : map.modules.find((m) => m.name === name)?.path) ?? null);
                setSelected(null);
                setMode('files');
              }}
            /></div>}
      </div>
    </Modal>
  );
}
