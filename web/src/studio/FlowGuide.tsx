import { Popover } from '@mantine/core';
import { useState } from 'react';

export interface GuideStep {
  title: string;
  hint: string;
  done: boolean;
  action?: { label: string; run: () => void };
}

/** A checklist that ticks itself off from what is on the canvas. Closed, its button still names the next step. */
export function FlowGuide({ steps }: { steps: GuideStep[] }) {
  const [open, setOpen] = useState(false);
  const next = steps.findIndex((s) => !s.done);

  return (
    <Popover opened={open} onChange={setOpen} position="bottom-start" width={300} withinPortal={false}>
      <Popover.Target>
        <button type="button" className="wb-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
          Guide {steps.filter((s) => s.done).length}/{steps.length}{next >= 0 && ` · ${steps[next].title}`} ▾
        </button>
      </Popover.Target>
      <Popover.Dropdown className="st-guide">
        <ol>
          {steps.map((s, i) => (
            <li key={s.title} className={s.done ? 'done' : i === next ? 'next' : ''}>
              <span>{s.done ? '✓' : i + 1}</span>
              <div>
                {s.title}
                {i === next && <p>{s.hint}</p>}
                {s.action && <button type="button" className="wb-btn" onClick={() => { setOpen(false); s.action!.run(); }}>{s.action.label}</button>}
              </div>
            </li>
          ))}
        </ol>
        <p>Drag items from the left. Draw an arrow from the right dot of a command or agent to what it should use. Click an arrow and press Delete to remove it.</p>
      </Popover.Dropdown>
    </Popover>
  );
}
