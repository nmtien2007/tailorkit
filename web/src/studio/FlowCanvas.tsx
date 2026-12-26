import dagre from '@dagrejs/dagre';
import {
  Background, BackgroundVariant, BaseEdge, Controls, Handle, Position, ReactFlow, getBezierPath, type Edge, type EdgeProps, type Node, type NodeProps,
} from '@xyflow/react';
import { useMemo } from 'react';
import type { FlowEdge, FlowNode } from '../flow';

// one colour per kind of thing, never decorative
const KIND_COLORS: Record<string, string> = {
  user: '#60a5fa',
  main: '#22d3ee',
  command: '#fbbf24',
  agent: '#a78bfa',
  skill: '#fb923c',
  'wiki-files': '#34d399',
};
export const kindColor = (id: string) => KIND_COLORS[id.split(':')[0]] ?? '#94a3b8';

export type NodeState = 'active' | 'done' | 'waiting' | null; // null: no scenario is playing
export type BoxData = { title: string; subtitle: string; color: string; state: NodeState; selected: boolean; dim: boolean; note?: string; tags: string[] };
export type WireData = { color: string | null; moving: boolean; reverse: boolean; dim: boolean };

const WIDTH = 240;

function Box({ data }: NodeProps<Node<BoxData>>) {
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
}

export function FlowCanvas({ nodes, edges, box, wire, onPick }: Props) {
  const positions = useMemo(() => {
    const g = new dagre.graphlib.Graph().setGraph({ rankdir: 'LR', nodesep: 24, ranksep: 90 }).setDefaultEdgeLabel(() => ({}));
    nodes.forEach((n) => g.setNode(n.id, { width: WIDTH, height: 130 }));
    edges.forEach((e) => g.setEdge(e.source, e.target));
    dagre.layout(g);
    return new Map(nodes.map((n) => [n.id, { x: g.node(n.id).x - WIDTH / 2, y: g.node(n.id).y - 65 }]));
  }, [nodes, edges]);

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
