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
export const PlusIcon = (p: Props) => <Icon {...p} d="M12 5v14M5 12h14" />;
export const DownloadIcon = (p: Props) => <Icon {...p} d="M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 20h14" />;
export const UploadIcon = (p: Props) => <Icon {...p} d="M12 16V5M7.5 9L12 4.5 16.5 9M5 20h14" />;
export const WarningIcon = (p: Props) => <Icon {...p} d="M12 4l9 16H3zM12 10v4M12 17h.01" />;
export const SlidersIcon = (p: Props) => <Icon {...p} d="M4 7h9M17 7h3M15 5v4M4 12h3M11 12h9M9 10v4M4 17h9M17 17h3M15 15v4" />;
export const FileQuestionIcon = (p: Props) => <Icon {...p} d="M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM14 3v5h5M10 12a2 2 0 1 1 2.500 1.950c-.300.100-.500.300-.500.650v.400M12 18h.01" />;
export const ChartIcon = (p: Props) => <Icon {...p} d="M4 4v16h16M9 16v-5M13.500 16V8M18 16v-3" />;
export const InfoIcon = (p: Props) => <Icon {...p} d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 11v5M12 8h.01" />;
export const BulbIcon = (p: Props) => <Icon {...p} d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.500 10.900c.300.300.500.700.500 1.100h6c0-.400.200-.800.500-1.100A6 6 0 0 0 12 3z" />;
export const CheckIcon = (p: Props) => <Icon {...p} d="M5 12.500l4.500 4.500L19 7.500" />;
