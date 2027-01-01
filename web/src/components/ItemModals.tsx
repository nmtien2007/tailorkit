import type { Kind, Overrides, PlanItem, Preview, Spec } from '../types';
import { addExtensions, applyUpload, saveEdit } from '../overrides';
import { itemFile } from '../toolkitFiles';
import { CustomItemModal } from './CustomItemModal';
import { EditItemModal } from './EditItemModal';
import { itemPath } from './ItemFormModal';
import { UploadModal } from './UploadModal';
import { KINDS } from '../types';

interface Props {
  preview: Preview | null;
  spec: Spec;
  overrides: Overrides;
  onOverrides: (o: Overrides) => void;
  beforeReplace: () => Promise<boolean>; // false: the current work could not be kept, so nothing is replaced
  adding: boolean;
  uploading: boolean;
  editing: { kind: Kind; item: PlanItem } | null;
  onAdded: () => void;
  onUploaded: () => void;
  onEdited: () => void;
}

/** Add, upload and edit an item: the same from the Plan step and from the flow. */
export function ItemModals({ preview, spec, overrides, onOverrides, beforeReplace, adding, uploading, editing, onAdded, onUploaded, onEdited }: Props) {
  const activeNames = (kind: Kind) => preview?.plan[kind].filter((i) => i.status === 'active' && !overrides.deleted[kind].includes(i.name)).map((i) => i.name) ?? [];
  const takenNames = preview ? KINDS.flatMap((k) => preview.plan[k].map((i) => i.name)) : [];

  return (
    <>
      <CustomItemModal
        opened={adding}
        onClose={onAdded}
        taken={takenNames}
        targets={spec.targets}
        usable={{ agents: activeNames('agents'), skills: activeNames('skills') }}
        bodies={preview?.bodies ?? {}}
        onAdd={(kind, item) => onOverrides({ ...overrides, custom: { ...overrides.custom, [kind]: [...overrides.custom[kind], item] } })}
      />

      {uploading && preview && (
        <UploadModal
          plan={preview.plan}
          onClose={onUploaded}
          onUpload={async (uploads, replace, hooks, servers) => {
            if (replace && !(await beforeReplace())) return false;
            const items = uploads.length ? applyUpload(overrides, preview.plan, uploads, replace) : overrides;
            onOverrides(addExtensions(items, hooks, servers));
            return true;
          }}
        />
      )}

      {editing && preview && (
        <EditItemModal
          kind={editing.kind}
          item={editing.item}
          suggested={preview.bodies[`${editing.kind}:${editing.item.name}`] ?? ''}
          path={itemFile(preview.files, editing.kind, editing.item.name)?.path ?? itemPath(spec.targets, editing.kind, editing.item.name)}
          bodies={preview.bodies}
          onClose={onEdited}
          onSave={(edit) => onOverrides(saveEdit(overrides, editing.kind, editing.item, edit))}
        />
      )}
    </>
  );
}
