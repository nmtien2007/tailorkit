/** Small outline icons, drawn with the current text colour. */
function Icon({ d, size = 16 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flex: 'none', verticalAlign: 'text-bottom' }}>
      <path d={d} />
    </svg>
  );
}

type Props = { size?: number };
export const FolderIcon = (p: Props) => <Icon {...p} d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />;
export const SearchIcon = (p: Props) => <Icon {...p} d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4" />;
export const CompassIcon = (p: Props) => <Icon {...p} d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM15.5 8.5l-2 5-5 2 2-5z" />;
export const BoxIcon = (p: Props) => <Icon {...p} d="M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9" />;
export const LockIcon = (p: Props) => <Icon size={13} {...p} d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3" />;
export const ChevronIcon = (p: Props) => <Icon {...p} d="M9 6l6 6-6 6" />;
export const FileIcon = (p: Props) => <Icon {...p} d="M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM14 3v5h5" />;
export const FilterIcon = (p: Props) => <Icon {...p} d="M4 7h16M7 12h10M10 17h4" />;
export const CopyIcon = (p: Props) => <Icon {...p} d="M9 9h11v11H9zM5 15H4V4h11v1" />;
export const AlertIcon = (p: Props) => <Icon {...p} d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8v5M12 16h.01" />;
export const GaugeIcon = (p: Props) => <Icon {...p} d="M5 18a9 9 0 1 1 14 0M12 14l4-4" />;
export const ArrowLeftIcon = (p: Props) => <Icon {...p} d="M19 12H5M11 6l-6 6 6 6" />;
export const ArrowRightIcon = (p: Props) => <Icon {...p} d="M5 12h14M13 6l6 6-6 6" />;
