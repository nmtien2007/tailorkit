import { Panel, useReactFlow, useStore } from '@xyflow/react';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { FolderIcon } from '../components/icons';
import type { Tree } from '../folderTree';

export const ColorOf = createContext<(file: string) => string>(() => '#94a3b8');
export const baseName = (file: string) => file.split('/').pop()!;

export const FileGlyph = ({ size = 16 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 3h8l5 5v13H6zM14 3v5h5" />
  </svg>
);

export function FileRow({ file, selected, onPick }: { file: string; selected?: boolean; onPick: (f: string) => void }) {
  const colorOf = useContext(ColorOf);
  return (
    <button type="button" className={`ev-row${selected ? ' on' : ''}`} title={file} onClick={() => onPick(file)}>
      <span className="ev-glyph" style={{ color: colorOf(file) }}><FileGlyph size={14} /></span>
      <span>{baseName(file)}</span>
    </button>
  );
}

export function Explorer({ tree, isOpen, selected, onToggle, onPick }: {
  tree: Tree; isOpen: (p: string) => boolean; selected: string | null; onToggle: (p: string, open: boolean) => void; onPick: (f: string) => void;
}) {
  return (
    <>
      {tree.dirs.map((d) => (
        <div key={d.path}>
          <button type="button" className="ev-row" aria-expanded={isOpen(d.path)} title={d.path} onClick={() => onToggle(d.path, !isOpen(d.path))}>
            <b>{isOpen(d.path) ? '⌄' : '›'}</b>
            <FolderIcon size={15} />
            <span>{d.name}/</span>
          </button>
          {isOpen(d.path) && (
            <div className="ev-indent">
              <Explorer tree={d} isOpen={isOpen} selected={selected} onToggle={onToggle} onPick={onPick} />
            </div>
          )}
        </div>
      ))}
      {tree.files.map((f) => <FileRow key={f} file={f} selected={f === selected} onPick={onPick} />)}
    </>
  );
}

/** Folders the reader opened or closed by hand; top-level folders start open. */
export function useUnfolded(tree: Tree) {
  const [state, setState] = useState<Map<string, boolean>>(new Map());
  return {
    isOpen: (p: string) => state.get(p) ?? tree.dirs.some((d) => d.path === p),
    set: (paths: string[], open: boolean) => setState((s) => new Map([...s, ...paths.map((p) => [p, open] as const)])),
  };
}

const TOKENS = /(\/\/.*$|#.*$|\/\*.*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\b(abstract|and|as|async|await|break|case|catch|class|const|continue|def|default|defer|del|do|elif|else|enum|except|export|extends|false|finally|for|from|func|function|go|if|implements|import|in|interface|is|lambda|let|new|nil|None|not|null|or|package|pass|private|protected|public|raise|return|static|struct|super|switch|this|throw|True|False|true|try|type|var|void|while|with|yield)\b|\b(\d+(?:\.\d+)?)\b|\b([A-Za-z_]\w*)(?=\()|\b([A-Z]\w*)\b/g;
const KINDS = ['comment', 'string', 'keyword', 'number', 'call', 'type'];

/** A small highlighter: enough to read a preview, not a parser. */
export function highlight(line: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of line.matchAll(TOKENS)) {
    const kind = KINDS[m.slice(1).findIndex((g) => g !== undefined)];
    out.push(line.slice(last, m.index), <span key={m.index} className={`tk-${kind}`}>{m[0]}</span>);
    last = m.index + m[0].length;
  }
  out.push(line.slice(last));
  return out;
}

export function Snippet({ text, from = 1, lines = 16 }: { text: string; from?: number; lines?: number }) {
  return (
    <pre className="ev-snippet">
      {text.split('\n').slice(from - 1, from - 1 + lines).map((line, i) => <div key={i}>{highlight(line) }{line ? null : ' '}</div>)}
    </pre>
  );
}

export function download(name: string, type: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Zoom({ locked, onLock }: { locked: boolean; onLock: () => void }) {
  const flow = useReactFlow();
  const zoom = useStore((s) => s.transform[2]);
  return (
    <Panel position="bottom-center">
      <div className="wb-zoom">
        <button type="button" title="Zoom out" onClick={() => void flow.zoomOut()}>−</button>
        <span>{Math.round(zoom * 100)}%</span>
        <button type="button" title="Zoom in" onClick={() => void flow.zoomIn()}>+</button>
        <button type="button" onClick={() => void flow.fitView({ duration: 300 })}>⛶ Fit</button>
        <button type="button" aria-pressed={locked} title="Keep the view still" onClick={onLock}>{locked ? '🔒' : '🔓'}</button>
      </div>
    </Panel>
  );
}
