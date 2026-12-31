import { useState } from 'react';
import { readStored, writeStored } from '../draft';

const HIDDEN = 'tailorkit:guide-hidden';

export interface GuideStep {
  title: string;
  hint: string;
  done: boolean;
  action?: { label: string; run: () => void };
}

/** A checklist that ticks itself off from what is on the canvas. */
export function FlowGuide({ steps }: { steps: GuideStep[] }) {
  const [hidden, setHidden] = useState(() => readStored<boolean>(HIDDEN) === true);
  const next = steps.findIndex((s) => !s.done);
  const toggle = () => {
    writeStored(HIDDEN, !hidden);
    setHidden(!hidden);
  };

  return (
    <div className="st-guide">
      <button type="button" className="st-guide-head" aria-expanded={!hidden} onClick={toggle}>
        <span>Guide · {steps.filter((s) => s.done).length}/{steps.length}</span>
        <span>{hidden ? '▸' : '▾'}</span>
      </button>
      {!hidden && (
        <ol>
          {steps.map((s, i) => (
            <li key={s.title} className={s.done ? 'done' : i === next ? 'next' : ''}>
              <span>{s.done ? '✓' : i + 1}</span>
              <div>
                {s.title}
                {i === next && <p>{s.hint}</p>}
                {s.action && <button type="button" className="wb-btn" onClick={s.action.run}>{s.action.label}</button>}
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
