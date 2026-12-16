import { Badge, Button, Card, Group, Select, Text, useComputedColorScheme } from '@mantine/core';
import Graph from 'graphology';
import forceAtlas2 from 'graphology-layout-forceatlas2';
import { useEffect, useMemo, useRef, useState } from 'react';
import Sigma from 'sigma';
import type { CodeMap } from '../types';

const MAX_DRAWN = 150;
// Archify category colours (cyan, green, violet, amber, rose, orange, slate), then extra hues for large maps.
const COLORS = ['#22d3ee', '#34d399', '#a78bfa', '#fbbf24', '#fb7185', '#fb923c', '#94a3b8', '#f472b6', '#a3e635', '#60a5fa'];
const UPSTREAM = '#a78bfa'; // files this one depends on
const DOWNSTREAM = '#34d399'; // files that depend on this one

/** "#rrggbb" + alpha -> "rgba(...)" (sigma accepts any CSS colour). */
function withAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** Never draws a whole large graph: top hotspots, one module, or one file with its neighbours. */
export function CodeGraph({ map }: { map: CodeMap }) {
  const holder = useRef<HTMLDivElement>(null);
  const [module, setModule] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const dark = useComputedColorScheme('light') === 'dark';

  const colorOf = useMemo(() => {
    const names = map.modules.map((m) => m.name);
    return (m: string) => COLORS[Math.max(0, names.indexOf(m)) % COLORS.length];
  }, [map]);

  const visible = useMemo(() => {
    if (focus) {
      const near = new Set([focus]);
      for (const [a, b] of map.edges) {
        if (a === focus) near.add(b);
        if (b === focus) near.add(a);
      }
      return map.nodes.filter((n) => near.has(n.id));
    }
    return map.nodes.filter((n) => !module || n.module === module);
  }, [map, module, focus]);
  const drawn = useMemo(() => visible.slice(0, MAX_DRAWN), [visible]);

  useEffect(() => {
    if (!holder.current) return;
    const graph = new Graph({ type: 'directed' });
    const entries = new Set(map.entryPoints);
    const labelColor = dark ? '#e9ecef' : '#212529';

    drawn.forEach((n, i) => {
      const angle = (2 * Math.PI * i) / drawn.length;
      graph.addNode(n.id, {
        x: Math.cos(angle),
        y: Math.sin(angle),
        size: n.id === focus ? 14 : entries.has(n.id) ? 9 + Math.sqrt(n.score) * 16 : 4 + Math.sqrt(n.score) * 16,
        label: n.id.split('/').pop(),
        color: colorOf(n.module),
        zIndex: n.id === focus ? 2 : 1,
      });
    });
    for (const [a, b] of map.edges) {
      if (graph.hasNode(a) && graph.hasNode(b) && a !== b && !graph.hasEdge(a, b)) {
        graph.addEdge(a, b, { type: 'arrow', size: 1.5, color: withAlpha(graph.getNodeAttribute(a, 'color'), dark ? 0.35 : 0.45) });
      }
    }
    if (drawn.length > 2) {
      forceAtlas2.assign(graph, {
        iterations: 300,
        settings: { ...forceAtlas2.inferSettings(graph), gravity: 1.2, scalingRatio: 8, strongGravityMode: true, barnesHutOptimize: drawn.length > 60 },
      });
    }

    let hovered: string | null = null;
    const sigma = new Sigma(graph, holder.current, {
      labelRenderedSizeThreshold: drawn.length <= 30 ? 0 : 6,
      labelColor: { color: labelColor },
      labelFont: 'Inter, system-ui, sans-serif',
      labelWeight: '500',
      labelSize: 12,
      defaultEdgeColor: dark ? '#495057' : '#ced4da',
      defaultDrawNodeHover: (ctx, data, settings) => {
        // Soft pill behind the hovered label instead of sigma's hard white box.
        const size = settings.labelSize;
        const font = settings.labelFont;
        ctx.font = `600 ${size}px ${font}`;
        const w = ctx.measureText(data.label ?? '').width;
        const pad = 6;
        ctx.fillStyle = dark ? '#25262b' : '#ffffff';
        ctx.shadowColor = 'rgba(0,0,0,0.25)';
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.roundRect(data.x + data.size + 4, data.y - size / 2 - pad / 2, w + pad * 2, size + pad, 6);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.fillStyle = labelColor;
        ctx.fillText(data.label ?? '', data.x + data.size + 4 + pad, data.y + size / 3);
      },
      // Hover: keep the node's neighbourhood vivid, fade everything else.
      nodeReducer: (node, data) => {
        if (!hovered || node === hovered || graph.areNeighbors(node, hovered)) return { ...data, forceLabel: !!hovered };
        return { ...data, color: dark ? '#373a40' : '#e9ecef', label: null, zIndex: 0 };
      },
      edgeReducer: (edge, data) => {
        if (!hovered) return data;
        if (graph.hasExtremity(edge, hovered)) return { ...data, color: graph.getNodeAttribute(hovered, 'color'), size: 2.5, zIndex: 1 };
        return { ...data, hidden: true };
      },
    });
    sigma.on('enterNode', ({ node }) => {
      hovered = node;
      holder.current!.style.cursor = 'pointer';
      sigma.refresh();
    });
    sigma.on('leaveNode', () => {
      hovered = null;
      holder.current!.style.cursor = 'default';
      sigma.refresh();
    });
    sigma.on('clickNode', ({ node }) => setFocus(node));
    return () => sigma.kill();
  }, [map, drawn, focus, dark, colorOf]);

  const selected = map.nodes.find((n) => n.id === focus);
  // Authored topology only: reach is read straight from the edges, nothing is inferred.
  const reach = useMemo(() => {
    if (!focus) return { up: [] as string[], down: [] as string[] };
    const up = new Set<string>();
    const down = new Set<string>();
    for (const [a, b] of map.edges) {
      if (a === focus && b !== focus) up.add(b);
      if (b === focus && a !== focus) down.add(a);
    }
    return { up: [...up].sort(), down: [...down].sort() };
  }, [map, focus]);
  const legend = useMemo(() => {
    const present = new Set(drawn.map((n) => n.module));
    return map.modules.filter((m) => present.has(m.name));
  }, [map, drawn]);

  return (
    <Card withBorder radius="md" p="md">
      <Group mb="sm" align="end">
        <Select label="Find a file" placeholder="Type to search" searchable clearable limit={30} w={360} data={map.nodes.map((n) => n.id)} value={focus} onChange={setFocus} />
        <Select
          label="Module"
          placeholder="All"
          clearable
          data={map.modules.map((m) => m.name)}
          value={module}
          onChange={(v) => {
            setModule(v);
            setFocus(null);
          }}
        />
        {focus && <Button variant="default" onClick={() => setFocus(null)}>Show overview</Button>}
        <Text size="sm" c="dimmed">
          {drawn.length} of {visible.length} files{map.truncated ? ' (map truncated)' : ''}. Hover to trace links, click to focus.
        </Text>
      </Group>

      <div
        ref={holder}
        style={{
          height: 480,
          borderRadius: 12,
          overflow: 'hidden',
          border: `1px solid ${dark ? '#1e293b' : '#e9ecef'}`,
          background: dark ? '#020617' : '#f8fafc',
        }}
      />

      <Group gap={6} mt="sm">
        {legend.map((m) => (
          <Badge
            key={m.name}
            variant="light"
            size="sm"
            radius="xl"
            style={{ cursor: 'pointer', color: colorOf(m.name), backgroundColor: withAlpha(colorOf(m.name), 0.14), textTransform: 'none' }}
            leftSection={<span style={{ width: 8, height: 8, borderRadius: '50%', background: colorOf(m.name), display: 'inline-block' }} />}
            onClick={() => {
              setModule(module === m.name ? null : m.name);
              setFocus(null);
            }}
          >
            {m.name}
          </Badge>
        ))}
      </Group>

      {selected && (
        <div className="ev-passport" style={{ marginTop: 12 }}>
          <div className="ev-label">Focused file</div>
          <Text fw={700} size="sm" style={{ color: colorOf(selected.module) }}>{selected.id}</Text>
          <Text size="xs" c="dimmed" mb="xs">{selected.symbols.join(', ') || 'no definitions'}</Text>
          <Group align="flex-start" grow>
            {([['Depends on', reach.up, UPSTREAM], ['Used by', reach.down, DOWNSTREAM]] as const).map(([title, ids, color]) => (
              <div key={title}>
                <div className="ev-label" style={{ color }}>{title} · {ids.length}</div>
                {ids.slice(0, 8).map((id) => (
                  <Text key={id} size="xs" className="ev-link" onClick={() => setFocus(id)}>{id}</Text>
                ))}
                {ids.length > 8 && <Text size="xs" c="dimmed">+{ids.length - 8} more</Text>}
              </div>
            ))}
          </Group>
        </div>
      )}
    </Card>
  );
}
