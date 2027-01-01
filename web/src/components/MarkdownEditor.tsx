import { ActionIcon, Button, Menu, SegmentedControl, Tooltip } from '@mantine/core';
import { useRef, useState, type ReactNode } from 'react';
import { CodeIcon, ListIcon, PlusIcon, SparklesIcon } from './icons';
import { MarkdownPreview } from './MarkdownPreview';

export const MAX_BODY = 20000;
const PLACEHOLDERS = ['{{write_scope}}', '{{roster}}'];

export interface Template {
  label: string;
  body: string;
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  templates: Template[];
  placeholder?: string;
}

/** Colour headings and placeholders. Colour only: a change of width would move the text away from the caret. */
function colour(line: string): ReactNode {
  if (/^#{1,6}\s/.test(line)) return <span className="md-heading">{line}</span>;
  return line.split(/(\{\{\w+\}\})/).map((part, i) => (i % 2 ? <span key={i} className="md-slot">{part}</span> : part));
}

export function MarkdownEditor({ value, onChange, templates, placeholder }: Props) {
  const [mode, setMode] = useState('write');
  const input = useRef<HTMLTextAreaElement>(null);
  const writing = mode === 'write';

  /** Replace [from, to) the way typing would, so that Ctrl+Z still works. */
  const insert = (text: string, from?: number, to?: number) => {
    const area = input.current;
    if (!area) return;
    area.focus();
    area.setSelectionRange(from ?? area.selectionStart, to ?? area.selectionEnd);
    if (document.execCommand('insertText', false, text)) return;
    area.setRangeText(text, area.selectionStart, area.selectionEnd, 'end');
    onChange(area.value.slice(0, MAX_BODY));
  };

  const wrap = (mark: string) => {
    const area = input.current;
    if (!area) return;
    const { selectionStart: from, selectionEnd: to } = area;
    const picked = value.slice(from, to);
    const fence = mark === '`' && picked.includes('\n');
    const open = fence ? '```\n' : mark;
    insert(`${open}${picked}${fence ? '\n```' : mark}`);
    area.setSelectionRange(from + open.length, from + open.length + picked.length);
  };

  /** Put `mark` in front of every line the selection touches. */
  const prefix = (mark: string) => {
    const area = input.current;
    if (!area) return;
    const from = value.lastIndexOf('\n', area.selectionStart - 1) + 1;
    const next = value.indexOf('\n', area.selectionEnd);
    const to = next < 0 ? value.length : next;
    insert(value.slice(from, to).split('\n').map((l) => mark + l).join('\n'), from, to);
  };

  const tools: [string, ReactNode, () => void][] = [
    ['Bold', <b>B</b>, () => wrap('**')],
    ['Italic', <i>I</i>, () => wrap('_')],
    ['Heading', <b>H</b>, () => prefix('## ')],
    ['List', <ListIcon />, () => prefix('- ')],
    ['Code', <CodeIcon />, () => wrap('`')],
  ];

  return (
    <div className="md">
      <div className="md-bar">
        <SegmentedControl size="sm" data={[{ value: 'write', label: 'Write' }, { value: 'preview', label: 'Preview' }]} value={mode} onChange={setMode} />
        <span className="md-sep" />
        {tools.map(([label, icon, run]) => (
          <Tooltip key={label} label={label} zIndex={400}>
            <ActionIcon variant="default" size="lg" aria-label={label} disabled={!writing} onClick={run}>{icon}</ActionIcon>
          </Tooltip>
        ))}
        <Menu position="bottom-end" zIndex={400} withinPortal>
          <Menu.Target>
            <Button variant="default" size="xs" className="md-templates" disabled={!writing}>Use template ▾</Button>
          </Menu.Target>
          <Menu.Dropdown mah={320} style={{ overflowY: 'auto' }}>
            <Menu.Label>Replaces the text (Ctrl+Z undoes it)</Menu.Label>
            {templates.map((t) => (
              <Menu.Item key={t.label} onClick={() => insert(t.body, 0, value.length)}>{t.label}</Menu.Item>
            ))}
          </Menu.Dropdown>
        </Menu>
      </div>
      <div className="md-bar md-slots">
        {PLACEHOLDERS.map((p) => (
          <button key={p} type="button" className="md-chip" disabled={!writing} onClick={() => insert(p)}>
            <PlusIcon size={13} /> {p}
          </button>
        ))}
      </div>
      <div className="md-scroll">
        {writing ? (
          <div className="md-stack">
            <div className="md-lines" aria-hidden="true">
              {value.split('\n').map((line, i) => (
                <div key={i}>
                  <span className="md-number">{i + 1}</span>
                  {line ? colour(line) : '\u200b'}
                </div>
              ))}
            </div>
            <textarea
              ref={input}
              className="md-input"
              aria-label="Instructions"
              placeholder={placeholder}
              maxLength={MAX_BODY}
              spellCheck={false}
              value={value}
              onChange={(e) => onChange(e.currentTarget.value)}
            />
          </div>
        ) : (
          <MarkdownPreview text={value} />
        )}
      </div>
      <div className="md-foot">
        <span className="md-tokens"><SparklesIcon size={14} /> ~{value ? Math.floor(value.length / 4) + 1 : 0} tokens (estimated)</span>
        <span>{value.length.toLocaleString('en')} / {MAX_BODY.toLocaleString('en')} characters</span>
      </div>
    </div>
  );
}
