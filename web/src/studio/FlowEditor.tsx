import { Menu } from '@mantine/core';
import {
  Background, BackgroundVariant, Controls, MarkerType, ReactFlow, useEdgesState, useNodesState, type Connection, type Edge, type Node,
  type ReactFlowInstance,
} from '@xyflow/react';
import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { IssueList } from '../components/IssueList';
import { buildGraph, toolHooks, toolsOf } from '../flow';
import { pendingUses, revertFlow, saveEdit, setStatus } from '../overrides';
import { itemFile } from '../toolkitFiles';
import { KINDS, type Kind, type Overrides, type PlanItem, type Preview } from '../types';
import { Snippet } from '../workbench/shared';
import { ExtensionDetails, ExtensionList, matchesQuery } from './ExtensionPanel';
import { autoLayout, Box, kindColor, NODE_HEIGHT, NODE_WIDTH, type BoxData } from './FlowCanvas';
import { FlowGuide, type GuideStep } from './FlowGuide';
import { readLayout, writeLayout, type Positions } from './layout';
import type { useHistory } from './useHistory';

const DRAG_TYPE = 'application/x-tailorkit-item';
const nodeTypes = { box: Box };
const ORDER: Kind[] = ['commands', 'agents', 'skills'];

const idOf = (kind: Kind, name: string) => `${kind.slice(0, -1)}:${name}`;
const kindOf = (id: string) => `${id.split(':')[0]}s` as Kind;
const label = (id: string) => (id.startsWith('command:') ? `/${id.slice(8)}` : id.split(':')[1]);
/** Who may use what: nothing uses a command, and a skill uses nothing. */
const canLink = (source: string, target: string) => source !== target && /^(command|agent):/.test(source) && /^(agent|skill):/.test(target);
// an arrow from an agent to an MCP server lets that agent use it
const canGrant = (source: string, target: string) => source.startsWith('agent:') && target.startsWith('mcp:');

interface Props {
  modes: ReactNode;
  targets: string[];
  preview: Preview;
  projectPath: string;
  history: ReturnType<typeof useHistory<Overrides>>;
  selected: string | null;
  onSelect: (id: string | null) => void;
  tried: boolean;
  onSimulate: () => void;
  overrides: Overrides;
  onOverrides: (o: Overrides) => void;
  onAdd: () => void;
  onUpload: () => void;
  onEdit: (kind: Kind, item: PlanItem) => void;
  onClose: () => void;
}

/** What is on the canvas is what gets exported: nodes are the items switched on, arrows are written into their files. */
export function FlowEditor({ targets: toolTargets, modes, preview, projectPath, history, selected, onSelect: setSelected, tried, onSimulate, overrides, onOverrides, onAdd, onUpload, onEdit, onClose }: Props) {
  const instance = useRef<ReactFlowInstance<Node<BoxData>, Edge> | null>(null);
  const dropAt = useRef<Positions>({});
  const canvas = useRef<HTMLDivElement>(null);
  // where the user put the boxes, kept between visits
  const saved = useRef(readLayout(projectPath));
  const remember = (moved: Node[]) => {
    for (const n of moved) saved.current[n.id] = n.position;
    writeLayout(projectPath, saved.current);
  };

  const items = useMemo(
    () => new Map(KINDS.flatMap((k) => preview.plan[k].filter((i) => !overrides.deleted[k].includes(i.name)).map((i) => [idOf(k, i.name), i] as const))),
    [preview, overrides.deleted],
  );
  const onCanvas = useMemo(() => [...items].filter(([, i]) => i.status === 'active').map(([id]) => id), [items]);
  const graph = useMemo(() => buildGraph(preview), [preview]);
  const [query, setQuery] = useState('');

  // the arrows of each item: what the user set, else what its file says
  const links = useMemo(() => {
    const active = new Set(onCanvas);
    return new Map(onCanvas.map((id) => {
      const set = pendingUses(overrides, kindOf(id), id.split(':')[1]);
      const out = set
        ? set.map((target) => ({ target, inferred: false }))
        : graph.edges.filter((e) => e.source === id).map((e) => ({ target: e.target, inferred: e.inferred }));
      return [id, out.filter((l) => active.has(l.target) && canLink(id, l.target))];
    }));
  }, [onCanvas, graph, overrides]);

  // hooks and servers that are switched on get a box too
  const extensions = useMemo(() => new Map<string, { title: string; kind: string; note: string }>([
    ...overrides.mcp.filter((s) => s.status !== 'disabled').map((s) => [`mcp:${s.name}`, { title: s.name, kind: 'MCP server', note: s.config.url ?? [s.config.command, ...(s.config.args ?? [])].join(' ') }] as [string, { title: string; kind: string; note: string }]),
    ...overrides.hooks.filter((h) => h.status !== 'disabled').map((h) => [`hook:${h.name}`, { title: h.name, kind: 'hook', note: [h.event, h.matcher].filter(Boolean).join(' · ') }] as [string, { title: string; kind: string; note: string }]),
    ...preview.hooks.filter((h) => h.builtin).map((h) => [`hook:${h.name}`, { title: h.name, kind: 'hook', note: `${h.event} · codebase map` }] as [string, { title: string; kind: string; note: string }]),
  ]), [overrides.mcp, overrides.hooks, preview.hooks]);
  const boxes = useMemo(() => [...onCanvas, ...extensions.keys()], [onCanvas, extensions]);

  const grants = useMemo(() => overrides.mcp.flatMap((s) => (s.status === 'disabled' ? [] : (s.agents ?? [])
    .filter((a) => onCanvas.includes(`agent:${a}`))
    .map((a) => ({ source: `agent:${a}`, target: `mcp:${s.name}` })))), [overrides.mcp, onCanvas]);
  // which hooks an agent sets off follows from its tools: shown, never drawn by hand
  const fired = useMemo(() => onCanvas.filter((id) => id.startsWith('agent:')).flatMap((source) =>
    toolHooks(preview, toolsOf(preview, source.slice(6))).filter((h) => extensions.has(`hook:${h.name}`)).map((h) => ({ source, target: `hook:${h.name}` }))), [onCanvas, preview, extensions]);

  const [nodes, setNodes, onNodesChange] = useNodesState<Node<BoxData>>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);

  const wanted = useMemo(() => [...links].flatMap(([source, out]) => out.map((l) => ({ source, ...l }))), [links]);

  useEffect(() => {
    setNodes((previous) => {
      const known = new Map(previous.map((n) => [n.id, n]));
      // the first drawing is laid out; after that nodes stay where they are
      const layout = autoLayout(boxes, [...wanted, ...grants, ...fired]);
      // a box with no place of its own goes under the ones the user arranged
      const arranged = previous.length > 0 || Object.keys(saved.current).length > 0;
      let below = Math.max(0, ...previous.map((n) => n.position.y + NODE_HEIGHT), ...boxes.map((id) => (saved.current[id]?.y ?? -NODE_HEIGHT) + NODE_HEIGHT));
      const place = (id: string) => {
        let position = dropAt.current[id] ?? saved.current[id] ?? (arranged ? null : layout.get(id)!);
        if (!position) {
          position = { x: 0, y: below + 16 };
          below += NODE_HEIGHT + 16;
        }
        delete dropAt.current[id];
        return position;
      };
      return boxes.map((id) => {
        const [kind] = id.split(':');
        const extra = extensions.get(id);
        if (extra) {
          const data: BoxData = {
            title: extra.title, subtitle: extra.kind, color: kindColor(id), state: null, selected: id === selected, dim: false, note: extra.note,
            tags: kind === 'mcp' && !grants.some((g) => g.target === id) ? ['main session only'] : [],
          };
          const old = known.get(id);
          return old ? { ...old, data } : { id, type: 'box', position: place(id), data, deletable: false };
        }
        const item = items.get(id)!;
        const unused = kind !== 'command' && !wanted.some((l) => l.target === id);
        const data: BoxData = {
          title: label(id), subtitle: kind, color: kindColor(id), state: null, selected: id === selected, dim: false, note: item.description,
          tags: [item.origin === 'template' ? '' : item.origin === 'imported' ? 'yours' : 'custom', unused ? 'not linked' : ''].filter(Boolean),
        };
        const old = known.get(id);
        return old ? { ...old, data } : { id, type: 'box', position: place(id), data, deletable: false };
      });
    });
  }, [boxes, extensions, items, selected, wanted, grants, fired, setNodes]);

  // once the user has arranged anything, keep every box, so the simulation can draw the same picture
  useEffect(() => {
    if (Object.keys(saved.current).length && nodes.some((n) => !saved.current[n.id])) remember(nodes);
  });

  useEffect(() => {
    setEdges((previous) => {
      const picked = new Set(previous.filter((e) => e.selected).map((e) => e.id));
      const arrows = [
        ...wanted.map((l) => ({ ...l, dash: l.inferred ? '5 4' : undefined, fixed: false })),
        ...grants.map((l) => ({ ...l, dash: undefined, fixed: false })),
        ...fired.map((l) => ({ ...l, dash: '2 5', fixed: true })),
      ];
      return arrows.map(({ source, target, dash, fixed }) => {
        const id = `${source}>${target}`;
        const color = kindColor(target);
        return {
          id, source, target, selected: picked.has(id), markerEnd: { type: MarkerType.ArrowClosed, color },
          selectable: !fixed, deletable: !fixed,
          style: { stroke: color, strokeWidth: picked.has(id) ? 4 : 2, strokeDasharray: dash },
        };
      });
    });
  }, [wanted, grants, fired, setEdges]);

  const targets = (id: string) => (links.get(id) ?? []).map((l) => l.target);
  const setUses = (id: string, uses: string[] | undefined) => onOverrides(saveEdit(overrides, kindOf(id), items.get(id)!, { uses }));

  const withoutGrants = (from: Overrides, gone: { source: string; target: string }[]): Overrides => ({
    ...from,
    mcp: from.mcp.map((s) => {
      const drop = gone.filter((e) => e.target === `mcp:${s.name}`).map((e) => e.source.slice(6));
      return drop.length ? { ...s, agents: (s.agents ?? []).filter((a) => !drop.includes(a)) } : s;
    }),
  });

  const connect = ({ source, target }: Connection) => {
    if (canGrant(source, target)) {
      const agent = source.slice(6);
      onOverrides({ ...overrides, mcp: overrides.mcp.map((s) => (`mcp:${s.name}` === target && !s.agents?.includes(agent) ? { ...s, agents: [...(s.agents ?? []), agent] } : s)) });
      setSelected(target);
      return;
    }
    if (canLink(source, target) && !targets(source).includes(target)) setUses(source, [...targets(source), target]);
    setSelected(source);
  };

  const removeEdges = (gone: Edge[]) => {
    const uses = gone.filter((e) => canLink(e.source, e.target));
    let next = withoutGrants(overrides, gone.filter((e) => canGrant(e.source, e.target)));
    for (const source of new Set(uses.map((e) => e.source))) {
      const drop = new Set(uses.filter((e) => e.source === source).map((e) => e.target));
      next = saveEdit(next, kindOf(source), items.get(source)!, { uses: targets(source).filter((t) => !drop.has(t)) });
    }
    onOverrides(next);
  };

  const move = (id: string, index: number, by: number) => {
    const next = [...targets(id)];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    setUses(id, next);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && e.target.closest('input, textarea');
      if (typing || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'z') return;
      e.preventDefault();
      if (e.shiftKey) history.redo();
      else history.undo();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const withoutArrows = () =>
    [...links].reduce((next, [id, out]) => (out.length ? saveEdit(next, kindOf(id), items.get(id)!, { uses: [] }) : next), withoutGrants(overrides, grants));

  const emptyCanvas = () => {
    onOverrides(onCanvas.reduce((next, id) => setStatus(next, kindOf(id), items.get(id)!, false), withoutArrows()));
    setSelected(null);
  };

  const switchOn = (id: string) => onOverrides(setStatus(overrides, kindOf(id), items.get(id)!, true));

  const drop = (e: DragEvent) => {
    e.preventDefault();
    const id = e.dataTransfer.getData(DRAG_TYPE);
    if (!items.has(id) || !instance.current) return;
    const at = instance.current.screenToFlowPosition({ x: e.clientX, y: e.clientY });
    const position = { x: at.x - NODE_WIDTH / 2, y: at.y - 30 };
    saved.current[id] = position;
    writeLayout(projectPath, saved.current);
    if (onCanvas.includes(id)) setNodes((all) => all.map((n) => (n.id === id ? { ...n, position } : n)));
    else {
      dropAt.current[id] = position;
      switchOn(id);
    }
    setSelected(id);
  };

  const tidy = () => {
    const layout = autoLayout(boxes, [...wanted, ...grants, ...fired]);
    saved.current = {};
    writeLayout(projectPath, null);
    setNodes((all) => all.map((n) => ({ ...n, position: layout.get(n.id)! })));
    window.requestAnimationFrame(() => instance.current?.fitView({ padding: 0.12, maxZoom: 1.1 }));
  };

  const commands = onCanvas.filter((id) => id.startsWith('command:'));
  const guessed = wanted.filter((l) => l.inferred).length;
  const ownFiles = preview.ownSetup || overrides.uploads.length > 0;
  const confirmGuesses = () =>
    onOverrides([...links].reduce(
      (next, [id, out]) => (out.some((l) => l.inferred) ? saveEdit(next, kindOf(id), items.get(id)!, { uses: out.map((l) => l.target) }) : next),
      overrides,
    ));
  const guide: GuideStep[] = [
    {
      title: 'Have a command',
      hint: 'A command is what you type to start a flow. Add one with “+ New item” or drag one from the left.',
      done: commands.length > 0,
      action: onCanvas.length && !history.canUndo && !ownFiles ? { label: 'Start from an empty canvas', run: emptyCanvas } : undefined,
    },
    {
      title: 'Say what the command uses',
      hint: 'Drag an agent or skill onto the canvas, then draw an arrow from the command’s right dot to it.',
      done: commands.some((id) => links.get(id)!.length > 0),
    },
    ...(ownFiles
      ? [{
          title: 'Confirm the guessed arrows',
          hint: `${guessed} dashed arrows are guesses from names in your files. Remove the wrong ones, then confirm the rest.`,
          done: !guessed,
          action: guessed ? { label: 'Confirm all', run: confirmGuesses } : undefined,
        }]
      : []),
    {
      title: 'No broken links',
      hint: 'See the messages on the right: switch the missing item on, or remove the arrow.',
      done: onCanvas.length > 0 && !preview.issues.some((i) => i.code.startsWith('flow-')),
    },
    { title: 'Play it', hint: 'Watch a request travel through your flow.', done: tried, action: { label: 'Open the simulation', run: onSimulate } },
  ];

  const item = selected ? items.get(selected) : undefined;
  const chosen = selected && item?.status === 'active' ? links.get(selected)! : [];
  const edited = selected && item ? pendingUses(overrides, kindOf(selected), selected.split(':')[1]) : undefined;
  const file = selected && item ? itemFile(preview.files, kindOf(selected), selected.split(':')[1]) : undefined;
  const found = (kind: Kind) => [...items].filter(([id, i]) => kindOf(id) === kind && matchesQuery(query, label(id), i.description));
  const extension = !!selected && /^(hook|mcp):/.test(selected);
  const agents = onCanvas.filter((id) => id.startsWith('agent:')).map((id) => id.slice(6));
  // the right column is there only when it has something to say
  const picked = !!item || extension;
  const side = picked || preview.issues.length > 0;

  /** Opening the column narrows the canvas: the box that was clicked is brought back into view. */
  const reveal = (node: Node) => window.requestAnimationFrame(() => {
    const flow = instance.current;
    const width = canvas.current?.clientWidth;
    if (!flow || !width) return;
    const { x, y, zoom } = flow.getViewport();
    const over = (node.position.x + NODE_WIDTH) * zoom + x - (width - 16);
    if (over > 0) void flow.setViewport({ x: x - over, y, zoom }, { duration: 150 });
  });

  return (
      <div className="wb st">
        <header className="wb-top">
          <div className="brand-mark">T</div>
          <b>Studio</b>
          {modes}
          <span className="ev-chip">{onCanvas.length} items · {wanted.length + grants.length} links</span>
          <FlowGuide steps={guide} />
          <div className="wb-grow" />
          <button type="button" className="wb-btn" title="Ctrl+Z" disabled={!history.canUndo} onClick={history.undo}>↶ Undo</button>
          <button type="button" className="wb-btn" title="Ctrl+Shift+Z" disabled={!history.canRedo} onClick={history.redo}>↷ Redo</button>
          <Menu position="bottom-end" width={300}>
            <Menu.Target>
              <button type="button" className="wb-btn">Reset ▾</button>
            </Menu.Target>
            <Menu.Dropdown>
              <Menu.Item disabled={!wanted.length && !grants.length} onClick={() => onOverrides(withoutArrows())}>Clear arrows</Menu.Item>
              <Menu.Item disabled={!onCanvas.length} onClick={emptyCanvas}>Empty canvas</Menu.Item>
              <Menu.Item onClick={() => onOverrides(revertFlow(overrides))}>
                Revert flow
                <span className="st-menu-note">Arrows and items back to how they started. Items you added and text you rewrote are kept.</span>
              </Menu.Item>
            </Menu.Dropdown>
          </Menu>
          <button type="button" className="wb-btn" onClick={tidy}>Tidy up</button>
          <button type="button" className="wb-btn" onClick={onClose}>✓ Done</button>
        </header>

        <div className={`wb-body${side ? '' : ' no-side'}`}>
          <aside className="wb-side">
            <div className="ev-scroll">
              <button type="button" className="wb-btn primary" onClick={onAdd}>+ New item</button>
              <button type="button" className="wb-btn st-upload" onClick={onUpload}>⇪ Upload</button>
              <input type="search" className="st-search" aria-label="Search" placeholder="Search…" value={query} onChange={(e) => setQuery(e.target.value)} />
              {ORDER.filter((kind) => !query || found(kind).length > 0).map((kind) => (
                <div key={kind}>
                  <div className="ev-label">{kind}</div>
                  {found(kind).map(([id, i]) => (
                    <button
                      key={id}
                      type="button"
                      draggable
                      className={`ev-row st-item${i.status === 'active' ? ' used' : ''}`}
                      title={i.status === 'active' ? 'On the canvas' : 'Drag onto the canvas, or click to add'}
                      onDragStart={(e) => e.dataTransfer.setData(DRAG_TYPE, id)}
                      onClick={() => {
                        if (i.status !== 'active') switchOn(id);
                        setSelected(id);
                      }}
                    >
                      <i style={{ background: kindColor(id) }} />
                      <span>{label(id)}</span>
                      <small>{i.status === 'active' ? '✓' : '+'}</small>
                    </button>
                  ))}
                </div>
              ))}
              <ExtensionList targets={toolTargets} overrides={overrides} onOverrides={onOverrides} selected={selected} onSelect={setSelected} query={query} />
              {!!query && ![...ORDER.flatMap(found), ...[...overrides.hooks, ...overrides.mcp].filter((x) => matchesQuery(query, x.name, JSON.stringify(x)))].length && (
                <p className="st-hint">Nothing matches.</p>
              )}
            </div>
          </aside>

          <main className="st-main">
            <div ref={canvas} className="st-canvas ev-map wb-dots" onDragOver={(e) => e.preventDefault()} onDrop={drop}>
              <ReactFlow
                nodes={nodes}
                edges={edges}
                nodeTypes={nodeTypes}
                colorMode="dark"
                onInit={(i) => { instance.current = i; }}
                onNodesChange={onNodesChange}
                onNodeDragStop={(_, __, moved) => remember(moved)}
                onEdgesChange={(changes) => onEdgesChange(changes.filter((c) => c.type !== 'remove'))}
                onEdgesDelete={removeEdges}
                onConnect={connect}
                isValidConnection={(c) => canLink(c.source, c.target) || canGrant(c.source, c.target)}
                onNodeClick={(_, n) => {
                  setSelected(n.id);
                  reveal(n);
                }}
                onPaneClick={() => setSelected(null)}
                deleteKeyCode={['Backspace', 'Delete']}
                minZoom={0.2}
                fitView
                fitViewOptions={{ padding: 0.12, maxZoom: 1.1 }}
              >
                <Background variant={BackgroundVariant.Dots} gap={22} size={1.5} />
                <Controls showInteractive={false} />
              </ReactFlow>
            </div>
          </main>

          {side && <aside className="wb-side wb-inspector">
            <div className="ev-scroll">
              {picked && <button type="button" className="st-close" aria-label="Close" onClick={() => setSelected(null)}>✕</button>}
              <IssueList issues={preview.issues} />
              {extension && (
                <ExtensionDetails targets={toolTargets} key={selected} overrides={overrides} onOverrides={onOverrides} selected={selected} onSelect={setSelected} preview={preview} agents={agents} />
              )}
              {selected && item && (
                <>
                  <b style={{ color: kindColor(selected) }}>{label(selected)}</b>
                  <p className="st-hint">{item.description}</p>
                  {item.status === 'active' && !selected.startsWith('skill:') && (
                    <>
                      <div className="ev-label">Uses, in this order</div>
                      {!chosen.length && <p className="st-hint">Nothing yet.</p>}
                      {chosen.map((l, i) => (
                        <div key={l.target} className="st-link">
                          <span>{i + 1}. {label(l.target)}{l.inferred ? ' (guessed)' : ''}</span>
                          <button type="button" aria-label={`Move ${label(l.target)} up`} disabled={i === 0} onClick={() => move(selected, i, -1)}>↑</button>
                          <button type="button" aria-label={`Move ${label(l.target)} down`} disabled={i === chosen.length - 1} onClick={() => move(selected, i, 1)}>↓</button>
                          <button type="button" aria-label={`Remove link to ${label(l.target)}`} onClick={() => setUses(selected, targets(selected).filter((t) => t !== l.target))}>✕</button>
                        </div>
                      ))}
                      {!edited && chosen.some((l) => l.inferred) && (
                        <button type="button" className="wb-btn" onClick={() => setUses(selected, targets(selected))}>Confirm these links</button>
                      )}
                      {edited && <button type="button" className="wb-btn" onClick={() => setUses(selected, undefined)}>Reset links</button>}
                    </>
                  )}
                  <div className="st-actions">
                    <button type="button" className="wb-btn" onClick={() => onEdit(kindOf(selected), item)}>Edit text</button>
                    {item.status === 'active' && (
                      <button type="button" className="wb-btn" onClick={() => onOverrides(setStatus(overrides, kindOf(selected), item, false))}>Remove from flow</button>
                    )}
                  </div>
                  {file && (
                    <>
                      <b>{file.path}</b>
                      <Snippet text={file.content} lines={Infinity} />
                    </>
                  )}
                </>
              )}
            </div>
          </aside>}
        </div>
        <div className="st-note">
          Arrows are written into the files you export. <b>Dashed</b> arrows are guessed from names in your files; confirm them to write them down. Draw from an agent to an MCP server to let it use it. <b>Dotted</b> arrows show which hooks an agent sets off. Your project is never changed.
        </div>
      </div>
  );
}
