import dagre from '@dagrejs/dagre';
import {
  Background, BackgroundVariant, BaseEdge, Controls, Handle, Position, ReactFlow, getBezierPath, type Edge, type EdgeProps, type Node, type NodeProps,
} from '@xyflow/react';
import { useMemo } from 'react';
import type { FlowEdge, FlowNode } from '../flow';
import type { Positions } from './layout';

// one colour per kind of thing, never decorative
const KIND_COLORS: Record<string, string> = {
  user: '#60a5fa',
  main: '#22d3ee',
  command: '#fbbf24',
  agent: '#a78bfa',
  skill: '#fb923c',
  hook: '#f87171',
  mcp: '#f472b6',
  'wiki-files': '#34d399',
};
export const kindColor = (id: string) => KIND_COLORS[id.split(':')[0]] ?? '#94a3b8';

export type NodeState = 'active' | 'done' | 'waiting' | null; // null: no scenario is playing
export type BoxData = { title: string; subtitle: string; color: string; state: NodeState; selected: boolean; dim: boolean; note?: string; tags: string[] };
export type WireData = { color: string | null; moving: boolean; reverse: boolean; dim: boolean };

export const NODE_WIDTH = 240;
export const NODE_HEIGHT = 130;

/** Left-to-right positions for linked boxes; the ones with no arrow go in a grid underneath. */
export function autoLayout(ids: string[], edges: { source: string; target: string }[]) {
  const joined = new Set(edges.flatMap((e) => [e.source, e.target]));
  const linked = ids.filter((id) => joined.has(id));
  const g = new dagre.graphlib.Graph().setGraph({ rankdir: 'LR', nodesep: 24, ranksep: 90 }).setDefaultEdgeLabel(() => ({}));
  linked.forEach((id) => g.setNode(id, { width: NODE_WIDTH, height: NODE_HEIGHT }));
  edges.forEach((e) => g.setEdge(e.source, e.target));
  dagre.layout(g);
  const placed = new Map(linked.map((id) => [id, { x: g.node(id).x - NODE_WIDTH / 2, y: g.node(id).y - NODE_HEIGHT / 2 }]));

  const lone = ids.filter((id) => !joined.has(id));
  const column = NODE_WIDTH + 24;
  const width = Math.max(0, ...[...placed.values()].map((p) => p.x + NODE_WIDTH));
  const columns = Math.max(Math.ceil(Math.sqrt(lone.length)), Math.floor((width + 24) / column), 1);
  const top = linked.length ? Math.max(...[...placed.values()].map((p) => p.y)) + NODE_HEIGHT + 60 : 0;
  lone.forEach((id, i) => placed.set(id, { x: (i % columns) * column, y: top + Math.floor(i / columns) * (NODE_HEIGHT + 24) }));
  return placed;
}

/** The user's own arrangement when it covers every item; you, the session and the files are put around it. */
function arrange(ids: string[], edges: { source: string; target: string }[], placed?: Positions) {
  const items = ids.filter((id) => /^(command|agent|skill):/.test(id));
  if (!placed || !items.length || items.some((id) => !placed[id])) return autoLayout(ids, edges);
  const xs = items.map((id) => placed[id].x);
  const y = items.reduce((sum, id) => sum + placed[id].y, 0) / items.length;
  const column = NODE_WIDTH + 90;
  const around: Positions = {
    user: { x: Math.min(...xs) - 2 * column, y },
    main: { x: Math.min(...xs) - column, y },
    'wiki-files': { x: Math.max(...xs) + column, y },
  };
  // hooks and servers are not arranged in the editor: they get a row of their own underneath
  const below = Math.max(...items.map((id) => placed[id].y)) + NODE_HEIGHT + 60;
  ids.filter((id) => /^(hook|mcp):/.test(id)).forEach((id, i) => { around[id] = { x: Math.min(...xs) + i * (NODE_WIDTH + 24), y: below }; });
  return new Map(ids.map((id) => [id, placed[id] ?? around[id]]));
}

export function Box({ data }: NodeProps<Node<BoxData>>) {
  return (
    <div
      className={`st-node${data.state ? ` ${data.state}` : ''}${data.selected ? ' selected' : ''}`}
      style={{ '--kind': data.color, opacity: data.dim ? 0.25 : 1 } as React.CSSProperties}
    >
      <Handle type="target" position={Position.Left} />
      <header>
        <span className="st-kind">{data.subtitle}</span>
        {data.state && <span className="st-state">{data.state === 'done' ? '✓ done' : data.state}</span>}
      </header>
      <b title={data.title}>{data.title}</b>
      {data.note && <p>{data.note}</p>}
      {!!data.tags.length && <footer>{data.tags.map((t) => <span key={t}>{t}</span>)}</footer>}
      <Handle type="source" position={Position.Right} />
    </div>
  );
}

/** Edge with dots travelling along it while it carries the current message. */
function Wire(props: EdgeProps<Edge<WireData>>) {
  const [path] = getBezierPath(props);
  const { color, moving, reverse, dim } = props.data!;
  return (
    <>
      <BaseEdge path={path} style={{ ...props.style, opacity: dim ? 0.15 : 1, ...(color && { stroke: color, strokeWidth: 2.5, filter: `drop-shadow(0 0 5px ${color})` }) }} />
      {color && moving && [0, 1, 2].map((i) => (
        <circle key={i} r="4.5" fill={color}>
          <animateMotion dur="1.2s" begin={`${-i * 0.4}s`} repeatCount="indefinite" path={path} keyPoints={reverse ? '1;0' : '0;1'} keyTimes="0;1" calcMode="linear" />
        </circle>
      ))}
    </>
  );
}

const nodeTypes = { box: Box };
const edgeTypes = { wire: Wire };

interface Props {
  nodes: FlowNode[];
  edges: FlowEdge[];
  box: (n: FlowNode) => BoxData;
  wire: (e: FlowEdge) => WireData;
  onPick: (id: string) => void;
  placed?: Positions;
}

export function FlowCanvas({ nodes, edges, box, wire, onPick, placed }: Props) {
  const positions = useMemo(() => arrange(nodes.map((n) => n.id), edges, placed), [nodes, edges, placed]);

  return (
    <ReactFlow
      key={nodes.map((n) => n.id).join()}
      nodes={nodes.map((n): Node<BoxData> => ({ id: n.id, type: 'box', position: positions.get(n.id)!, data: box(n) }))}
      edges={edges.map((e): Edge<WireData> => ({ id: e.id, source: e.source, target: e.target, type: 'wire', style: e.inferred ? { strokeDasharray: '5 4' } : undefined, data: wire(e) }))}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      colorMode="dark"
      nodesDraggable={false}
      nodesConnectable={false}
      onNodeClick={(_, n) => onPick(n.id)}
      minZoom={0.2}
      fitView
      fitViewOptions={{ padding: 0.12, maxZoom: 1.1 }}
    >
      <Background variant={BackgroundVariant.Dots} gap={22} size={1.5} />
      <Controls showInteractive={false} />
    </ReactFlow>
  );
}
