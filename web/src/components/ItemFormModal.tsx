import { Modal } from '@mantine/core';
import type { ReactNode } from 'react';
import { BotIcon, FolderIcon, PuzzleIcon, TerminalIcon } from './icons';
import { MarkdownEditor, type Template } from './MarkdownEditor';
import type { Kind } from '../types';

export const KIND_ICON = { agents: BotIcon, skills: PuzzleIcon, commands: TerminalIcon };

/** Where the item ends up in the exported toolkit. */
export function itemPath(targets: string[], kind: Kind, name: string) {
  if (!targets.includes('claude-code')) return `.agents/skills/${name}/SKILL.md`;
  return kind === 'agents' ? `.claude/agents/${name}.md` : `.claude/skills/${name}/SKILL.md`;
}

interface Props {
  opened: boolean;
  onClose: () => void;
  /** Picks the icon, unless one is given. */
  kind?: Kind;
  icon?: typeof BotIcon;
  title: string;
  subtitle: string;
  path: string;
  /** Something was typed: a stray Escape must not throw it away. */
  dirty: boolean;
  fields: ReactNode;
  /** Shown on the right in place of the Markdown editor, which the three below belong to. */
  main?: ReactNode;
  body?: string;
  onBody?: (body: string) => void;
  templates?: Template[];
  bodyPlaceholder?: string;
  note?: ReactNode;
  status: { ready: boolean; text: string };
  actions: ReactNode;
}

/** Room for long instructions: short fields on the left, a full-height editor on the right. */
export function ItemFormModal(props: Props) {
  const Icon = props.icon ?? KIND_ICON[props.kind ?? 'agents'];
  return (
    <Modal.Root opened={props.opened} onClose={props.onClose} zIndex={300} centered closeOnClickOutside={false} closeOnEscape={!props.dirty}>
      <Modal.Overlay />
      <Modal.Content classNames={{ content: 'if-modal' }}>
        <header className="if-head">
          <span className="if-logo"><Icon size={32} /></span>
          <div className="if-titles">
            <Modal.Title className="if-title">{props.title}</Modal.Title>
            <div className="if-sub">
              <span>{props.subtitle}</span>
              <span className="if-path"><FolderIcon size={14} /> {props.path}</span>
            </div>
          </div>
          <Modal.CloseButton aria-label="Close" size="lg" />
        </header>
        <div className="if-columns">
          <div className="if-fields">{props.fields}</div>
          <div className="if-main">
            {props.main ?? <MarkdownEditor value={props.body ?? ''} onChange={(v) => props.onBody?.(v)} templates={props.templates ?? []} placeholder={props.bodyPlaceholder} />}
            {props.note}
          </div>
        </div>
        <footer className="if-foot">
          <span className={props.status.ready ? 'if-status ready' : 'if-status'} role="status">{props.status.text}</span>
          <div className="if-actions">{props.actions}</div>
        </footer>
      </Modal.Content>
    </Modal.Root>
  );
}
