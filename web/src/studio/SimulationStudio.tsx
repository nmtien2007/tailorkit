import { useMediaQuery } from '@mantine/hooks';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { buildGraph, scenarios, simulate, stepTokens, type FlowEdge, type FlowNode, type SimStep } from '../flow';
import { itemFile } from '../toolkitFiles';
import type { Kind, Preview } from '../types';
import { download, Snippet } from '../workbench/shared';
import { FlowCanvas, kindColor, type BoxData, type NodeState, type WireData } from './FlowCanvas';
import { readLayout } from './layout';
import { TracePanel } from './TracePanel';

const SPEEDS = [0.5, 1, 2];
const KIND_LABELS: Record<string, string> = { user: 'you', main: 'session', 'wiki-files': 'files', mcp: 'MCP server' };
const ITEM = /^(command|agent|skill):/;
const CONFIG: Record<string, string> = { hook: 'hook', mcp: 'mcp' };
const UPSTREAM = '#a78bfa';
const DOWNSTREAM = '#34d399';

/** Everything reachable from `start` along (or against) the declared edges. */
function reach(edges: FlowEdge[], start: string, forward: boolean): Set<string> {
  const seen = new Set<string>();
  const queue = [start];
  while (queue.length) {
    const at = queue.pop()!;
    for (const e of edges) {
      const [from, to] = forward ? [e.source, e.target] : [e.target, e.source];
      if (from === at && !seen.has(to) && to !== start) {
        seen.add(to);
        queue.push(to);
      }
    }
  }
  return seen;
}

interface Props {
  modes: ReactNode;
  preview: Preview;
  projectPath: string;
  projectName: string;
  scenario: string | null | undefined;
  onScenario: (value: string | null) => void;
  request: string;
  onRequest: (value: string) => void;
  onClose: () => void;
}

export function SimulationStudio({ modes, preview, projectPath, projectName, scenario: chosen, onScenario, request, onRequest: setRequest, onClose }: Props) {
  const graph = useMemo(() => buildGraph(preview), [preview]);
  const options = useMemo(() => scenarios(preview), [preview]);
  // until one is chosen, or when the chosen item is switched off: /implement, else the first
  const scenario = chosen === null ? null
    : (options.find((o) => o.value === chosen) ?? options.find((o) => o.value === 'command:implement') ?? options[0])?.value ?? null;
  const placed = useMemo(() => readLayout(projectPath), [projectPath]);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<'trace' | 'file'>('trace');
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');

  // no scenario: the whole toolkit, playing every command and agent one after another
  const steps = useMemo(
    () => (scenario
      ? simulate(preview, scenario, request)
      : options.flatMap((o) => simulate(preview, o.value, request).map((s) => ({ ...s, text: `${o.value.split(':')[0] === 'command' ? o.label : o.value.split(':')[1]} · ${s.text}` })))),
    [preview, options, scenario, request],
  );
  const browsing = !scenario && !!selected; // a picked card shows its connections instead of the playback
  const step: SimStep | undefined = browsing ? undefined : steps[index];
  const last = steps.length - 1;

  // with a scenario, draw only who takes part in it
  const shown = useMemo(() => {
    if (!scenario) return graph;
    const flow = simulate(preview, scenario);
    const ids = new Set(flow.flatMap((s) => s.nodes));
    const used = new Set(flow.map((s) => s.edge));
    return { nodes: graph.nodes.filter((n) => ids.has(n.id)), edges: graph.edges.filter((e) => used.has(e.id)) };
  }, [preview, graph, scenario]);

  const jump = (i: number) => {
    setPlaying(false);
    if (!scenario) setSelected(null);
    setIndex(Math.max(0, Math.min(i, last)));
  };
  const choose = (value: string | null) => {
    onScenario(value);
    setSelected(null);
    setTab('trace');
    setIndex(0);
    setPlaying(false);
  };
  const togglePlay = () => {
    if (!steps.length) return;
    if (!scenario) setSelected(null);
    if (!playing && index >= last) setIndex(0);
    else if (!playing && steps[index].decision) setIndex(index + 1);
    setTab('trace');
    setPlaying(!playing);
  };

  useEffect(() => {
    if (!playing) return;
    if (index >= last) {
      setPlaying(false);
      return;
    }
    const timer = setTimeout(() => {
      setIndex(index + 1);
      if (scenario && steps[index + 1].decision) setPlaying(false); // the tour runs through
    }, 1800 / speed);
    return () => clearTimeout(timer);
  }, [playing, index, last, speed, steps, scenario]);

  const titleOf = (id: string) => graph.nodes.find((n) => n.id === id)?.title ?? id;
  const nodeState = (id: string): NodeState => {
    if (!step) return null;
    if (step.nodes.includes(id)) return 'active';
    return steps.slice(0, index).some((s) => s.nodes.includes(id)) ? 'done' : 'waiting';
  };
  const lens = browsing && selected ? { up: reach(graph.edges, selected, false), down: reach(graph.edges, selected, true) } : null;
  const inLens = (ids: Set<string>, id: string) => ids.has(id) || id === selected;

  const box = (n: FlowNode): BoxData => {
    const [kind, name] = n.id.split(':');
    const item = ITEM.test(n.id) ? preview.plan[`${kind}s` as Kind].find((i) => i.name === name) : undefined;
    const tokens = ITEM.test(n.id) ? itemFile(preview.files, `${kind}s` as Kind, name)?.tokens : undefined;
    const state = nodeState(n.id);
    const tone = lens?.up.has(n.id) ? UPSTREAM : lens?.down.has(n.id) ? DOWNSTREAM : null;
    return {
      title: n.title,
      subtitle: KIND_LABELS[kind] ?? kind,
      color: tone ?? kindColor(n.id),
      state,
      selected: n.id === selected,
      dim: !!lens && !tone && n.id !== selected,
      note: state === 'active' && step ? step.text : item?.description ?? n.subtitle,
      tags: [
        tokens ? `${tokens} tokens` : '',
        item?.tools ? `${item.tools.length} tools` : '',
        item?.writeScope?.length ? 'writes files' : '',
      ].filter(Boolean),
    };
  };

  const wire = (e: FlowEdge): WireData => {
    const up = !!lens && inLens(lens.up, e.source) && inLens(lens.up, e.target);
    const down = !!lens && inLens(lens.down, e.source) && inLens(lens.down, e.target);
    const current = step?.edge === e.id;
    return {
      color: current ? kindColor(step.reverse ? e.source : e.target) : up ? UPSTREAM : down ? DOWNSTREAM : null,
      moving: current && !reducedMotion,
      reverse: !!step?.reverse,
      dim: !!lens && !up && !down,
    };
  };

  const payload = (s: SimStep, i: number) => {
    const agent = preview.plan.agents.find((a) => `agent:${a.name}` === (s.reverse ? s.from : s.to));
    return {
      step: i + 1,
      event: s.kind,
      from: titleOf(s.from),
      to: s.to ? titleOf(s.to) : undefined,
      message: s.message,
      tools: agent?.tools,
      writeScope: agent?.writeScope?.length ? agent.writeScope : undefined,
      estimatedTokens: stepTokens(s) || undefined,
    };
  };

  const exportTrace = () =>
    download(
      `tailorkit-trace-${(scenario ?? 'toolkit').replace(':', '-')}.json`,
      'application/json',
      JSON.stringify({ simulated: true, project: projectName, scenario, steps: steps.map((s, i) => ({ ...payload(s, i), text: s.text, files: s.loads })) }, null, 2),
    );

  const spent = steps.slice(0, index + 1).reduce((sum, s) => sum + stepTokens(s), 0);
  const total = steps.reduce((sum, s) => sum + stepTokens(s), 0);
  const [selectedKind, selectedName] = (selected ?? '').split(':');
  const file = !selectedName ? undefined
    : CONFIG[selectedKind] ? preview.files.find((f) => f.kind === CONFIG[selectedKind])
      : itemFile(preview.files, `${selectedKind}s` as Kind, selectedName);
  const agents = graph.nodes.filter((n) => n.id.startsWith('agent:'));
  const showTrace = !!step && tab === 'trace';

  const scenarioRow = (value: string | null, label: string) => (
    <button key={label} type="button" className={`ev-row${scenario === value ? ' on' : ''}`} aria-pressed={scenario === value} onClick={() => choose(value)}>
      <span>{label}</span>
    </button>
  );

  return (
      <div className="wb st">
        <header className="wb-top">
          <div className="brand-mark">T</div>
          <b>Studio</b>
          {modes}
          <span className="ev-chip">workspace / {projectName}</span>
          {step && (
            <span className={`ev-chip ${step.decision ? 'warn' : 'good'}`} role="status">
              {step.decision ? 'Waiting for you' : playing ? 'Playing' : 'Paused'} · step {index + 1}/{steps.length}
            </span>
          )}
          <div className="wb-grow" />
          <button type="button" className="wb-btn" disabled={!steps.length} onClick={() => jump(0)}>↺ Reset</button>
          <button type="button" className="wb-btn" disabled={!steps.length} onClick={exportTrace}>⤓ Export trace</button>
          <button type="button" className="wb-btn" onClick={onClose}>✓ Done</button>
        </header>

        <div className="wb-body">
          <aside className="wb-side">
            <div className="ev-scroll">
              <label className="ev-label" htmlFor="st-request">Your prompt (optional)</label>
              <textarea id="st-request" rows={3} value={request} placeholder="Type a prompt, then pick a command or an agent" onChange={(e) => setRequest(e.target.value)} />
              <div className="ev-label">Commands</div>
              {options.filter((o) => o.value.startsWith('command:')).map((o) => scenarioRow(o.value, o.label))}
              <div className="ev-label">Ask an agent</div>
              {agents.map((a) => {
                const state = nodeState(a.id);
                return (
                  <button key={a.id} type="button" className={`ev-row st-agent ${state ?? ''}${scenario === a.id ? ' on' : ''}`} aria-pressed={scenario === a.id} onClick={() => choose(a.id)}>
                    <i />
                    <span>{a.title}</span>
                    <small>{state === 'active' ? 'active' : state === 'done' ? 'done' : ''}</small>
                  </button>
                );
              })}
              <div className="ev-label">Explore</div>
              {scenarioRow(null, 'Whole toolkit')}
            </div>
          </aside>

          <main className="st-main">
            <div className="st-canvas ev-map wb-dots">
              <FlowCanvas placed={scenario ? undefined : placed} nodes={shown.nodes} edges={shown.edges} box={box} wire={wire} onPick={(id) => { setPlaying(false); setSelected(id); setTab('file'); }} />
            </div>
            <div className="st-player">
              <button type="button" className="wb-btn" aria-label="Previous step" disabled={!steps.length || index === 0} onClick={() => jump(index - 1)}>⏮</button>
              <button type="button" className="wb-btn st-play" disabled={!steps.length} onClick={togglePlay}>
                {playing ? '⏸ Pause' : scenario && step?.decision ? '▶ I decided, continue' : '▶ Play'}
              </button>
              <button type="button" className="wb-btn" aria-label="Next step" disabled={!steps.length || index >= last} onClick={() => jump(index + 1)}>⏭</button>
              <label>
                Speed{' '}
                <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
                  {SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}
                </select>
              </label>
              <input type="range" aria-label="Step" min={0} max={Math.max(last, 0)} value={index} disabled={!steps.length} onChange={(e) => jump(Number(e.target.value))} />
              <span>{steps.length ? `${index + 1} / ${steps.length}` : 'Nothing to play'}</span>
            </div>
          </main>

          <aside className="wb-side wb-inspector">
            <div className="ev-scroll">
              <div className="ev-tabs">
                <button type="button" aria-pressed={showTrace} disabled={!steps.length} onClick={() => { setSelected(null); setTab('trace'); }}>Trace</button>
                <button type="button" aria-pressed={!showTrace} onClick={() => setTab('file')}>Selected</button>
              </div>
              {showTrace && <TracePanel steps={steps} index={index} payload={payload} onJump={jump} />}
              {!showTrace && !selected && <p className="st-hint">Click a card to see its file and what it is connected to.</p>}
              {!showTrace && selected && (
                <>
                  <b style={{ color: kindColor(selected) }}>{titleOf(selected)}</b>
                  {lens && ([['Fed by', lens.up, UPSTREAM], ['Feeds', lens.down, DOWNSTREAM]] as const).map(([label, ids, color]) => (
                    <div key={label}>
                      <div className="ev-label" style={{ color }}>{label} · {ids.size}</div>
                      {[...ids].map((id) => <button key={id} type="button" className="ev-row" onClick={() => setSelected(id)}><span>{titleOf(id)}</span></button>)}
                    </div>
                  ))}
                  {file && (
                    <>
                      <b>{file.path}</b>
                      <small>{file.tokens} tokens</small>
                      <Snippet text={file.content} lines={Infinity} />
                    </>
                  )}
                </>
              )}
            </div>
            {step && scenario && (
              <footer className="st-totals">
                <span>Tokens so far <b>~{spent.toLocaleString()}</b> of ~{total.toLocaleString()}</span>
                <span>Handoffs <b>{steps.slice(0, index + 1).filter((s) => s.kind === 'brief').length}</b></span>
              </footer>
            )}
          </aside>
        </div>
        <div className="st-note">
          Simulation of the flow <b>as designed</b>: Tailorkit runs no agents and calls no AI, so real agents may behave differently. Token numbers are estimates. Solid lines are declared in the files; dashed lines are inferred.
        </div>
      </div>
  );
}
