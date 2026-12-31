import type { ReactNode } from 'react';

const INLINE = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*\s][^*]*\*|(?<!\w)_[^_]+_(?!\w))/;

/** React elements only: the text is never turned into HTML. */
function inline(text: string): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    if (i % 2 === 0) return part;
    if (part.startsWith('`')) return <code key={i}>{part.slice(1, -1)}</code>;
    if (part.startsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
    return <em key={i}>{part.slice(1, -1)}</em>;
  });
}

const BLOCK = /^(```|#{1,6}\s|\s*[-*]\s|\s*\d+\.\s)/;

/** The part of Markdown that instructions use: headings, lists, code and paragraphs. */
export function MarkdownPreview({ text }: { text: string }) {
  const lines = text.split('\n');
  const out: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const key = i;
    const line = lines[i];
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (line.startsWith('```')) {
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i].startsWith('```'); i++) code.push(lines[i]);
      i++;
      out.push(<pre key={key}>{code.join('\n')}</pre>);
    } else if (heading) {
      const Tag = `h${Math.min(heading[1].length + 2, 6)}` as 'h3';
      out.push(<Tag key={key}>{inline(heading[2])}</Tag>);
      i++;
    } else if (/^\s*([-*]|\d+\.)\s/.test(line)) {
      const Tag = /^\s*\d/.test(line) ? 'ol' : 'ul';
      const items: ReactNode[] = [];
      for (; i < lines.length && /^\s*([-*]|\d+\.)\s/.test(lines[i]); i++) {
        items.push(<li key={i}>{inline(lines[i].replace(/^\s*([-*]|\d+\.)\s+/, ''))}</li>);
      }
      out.push(<Tag key={key}>{items}</Tag>);
    } else if (!line.trim()) {
      i++;
    } else {
      const paragraph = [line];
      for (i++; i < lines.length && lines[i].trim() && !BLOCK.test(lines[i]); i++) paragraph.push(lines[i]);
      out.push(<p key={key}>{inline(paragraph.join('\n'))}</p>);
    }
  }
  return <div className="md-preview">{out.length ? out : <p className="md-empty">Nothing to preview yet.</p>}</div>;
}
