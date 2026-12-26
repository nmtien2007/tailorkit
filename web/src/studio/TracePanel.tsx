import { useEffect, useRef, useState } from 'react';
import { stepTokens, type SimStep } from '../flow';
import { highlight } from '../workbench/shared';

interface Props {
  steps: SimStep[];
  index: number;
  payload: (s: SimStep, i: number) => object;
  onJump: (i: number) => void;
}

function Payload({ json }: { json: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => setCopied(false), [json]);
  return (
    <div className="st-payload">
      <button type="button" className="wb-btn" onClick={() => navigator.clipboard.writeText(json).then(() => setCopied(true))}>{copied ? 'Copied ✓' : 'Copy'}</button>
      <pre className="ev-snippet">{json.split('\n').map((line, i) => <div key={i} className="ev-line">{highlight(line)}</div>)}</pre>
    </div>
  );
}

/** Every step of the scenario; the current one is opened with what it passes on and what it loads. */
export function TracePanel({ steps, index, payload, onJump }: Props) {
  const current = useRef<HTMLLIElement>(null);
  useEffect(() => current.current?.scrollIntoView({ block: 'nearest' }), [index]);
  return (
    <ol className="st-trace">
      {steps.map((s, i) => {
        const state = i === index ? 'active' : i < index ? 'done' : 'waiting';
        return (
          <li key={i} className={`${state}${s.decision ? ' decision' : ''}`} ref={i === index ? current : undefined}>
            <button type="button" aria-current={i === index ? 'step' : undefined} onClick={() => onJump(i)}>
              <span className="st-dot">{state === 'done' ? '✓' : ''}</span>
              <small>Step {i + 1} · {s.kind}{stepTokens(s) ? ` · ~${stepTokens(s).toLocaleString()} tokens` : ''}</small>
              <span>{s.text}</span>
            </button>
            {i === index && (
              <div className="st-detail">
                {s.loads?.map((f) => <div key={f.path} className="st-file"><span>{f.path}</span><small>{f.tokens} tokens</small></div>)}
                <Payload json={JSON.stringify(payload(s, i), null, 2)} />
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
