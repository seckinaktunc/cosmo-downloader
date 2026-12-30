import { Fragment, useState, type ComponentPropsWithRef, type ReactNode } from 'react';
import { visibleQueueRows, type QueueViewport } from '@renderer/lib/queueWindow';
import { createPortal } from 'react-dom';
import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type Modifier
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  type SortingStrategy
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

const vertical: Modifier = ({ transform }) => ({ ...transform, x: 0 });

type Activator = ComponentPropsWithRef<'button'>;

export type SortableRow = {
  activator?: Activator;
  isSorting: boolean;
};

type SortableItemProps = {
  id: string;
  index: number;
  total: number;
  moving: boolean;
  children: (activator: Activator) => ReactNode;
};

function SortableItem({
  id,
  index,
  total,
  moving,
  children
}: SortableItemProps): React.JSX.Element {
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition } =
    useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      role="listitem"
      aria-setsize={total}
      aria-posinset={index + 1}
      data-queue-id={id}
      data-slot="sortable-item"
      data-dragging={moving || undefined}
      className={moving ? 'opacity-25' : undefined}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      {children({ ...attributes, ...listeners, ref: setActivatorNodeRef })}
    </div>
  );
}

type SortableProps<T> = {
  viewport: QueueViewport;
  current?: string;
  items: T[];
  selectedIds: Set<string>;
  canMove: (item: T) => boolean;
  previewMove: (items: T[], ids: string[], target: number) => T[] | null;
  onMove: (ids: string[], target: number) => Promise<void>;
  children: (item: T, index: number, sortable: SortableRow) => ReactNode;
};

type Drag = { id: string; ids: string[]; over: string };

export function Sortable<T extends { id: string }>({
  viewport,
  current,
  items,
  selectedIds,
  canMove,
  previewMove,
  onMove,
  children
}: SortableProps<T>): React.JSX.Element {
  const [drag, setDrag] = useState<Drag | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      // Leave Enter available for selecting a row.
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter', 'Tab'] }
    })
  );
  const movable = items.filter(canMove).map((item) => item.id);
  const activeIndex = items.findIndex((item) => item.id === drag?.id);
  const target = items.findIndex((item) => item.id === drag?.over);
  const preview = drag && previewMove(items, drag.ids, target);

  // Use the same positions as the saved order, including gaps left by fixed rows.
  const positions = new Map(preview?.filter(canMove).map((item, index) => [item.id, index]));
  const rowNumbers = new Map(preview?.map((item, index) => [item.id, index]));
  const rows = visibleQueueRows(
    items,
    viewport,
    (index) => canMove(items[index]),
    current,
    drag?.id,
    drag?.over,
    preview ? rowNumbers : undefined
  );
  const strategy: SortingStrategy = ({ rects, index }) => {
    const from = rects[index];
    const to = rects[positions.get(movable[index]) ?? index];
    if (!from) return null;
    if (!to) {
      const original = items.findIndex((item) => item.id === movable[index]);
      const destination = rowNumbers.get(movable[index]);
      if (destination === undefined) return null;
      return { x: 0, y: (destination - original) * viewport.height, scaleX: 1, scaleY: 1 };
    }
    return { x: 0, y: to.top - from.top, scaleX: 1, scaleY: 1 };
  };

  return (
    <DndContext
      sensors={sensors}
      modifiers={[vertical]}
      collisionDetection={closestCenter}
      onDragStart={({ active }) => {
        const id = String(active.id);
        const ids = selectedIds.has(id) ? movable.filter((key) => selectedIds.has(key)) : [id];
        setDrag({ id, ids, over: id });
      }}
      onDragOver={({ over }) => {
        setDrag((current) => current && { ...current, over: String(over?.id ?? current.id) });
      }}
      cancelDrop={async ({ over }) => {
        if (!drag || !over || drag.ids.includes(String(over.id))) return true;
        const index = items.findIndex((item) => item.id === over.id);
        if (!previewMove(items, drag.ids, index)) return true;
        // Wait for the new order before dnd-kit measures the drop animation's destination.
        await onMove(drag.ids, index);
        return false;
      }}
      onDragCancel={() => setDrag(null)}
      onDragEnd={() => setDrag(null)}
    >
      <SortableContext items={movable} strategy={strategy}>
        {rows.map((index, slot) => {
          const item = items[index];
          const gap = index - (rows[slot - 1] ?? -1) - 1;
          return (
            <Fragment key={item.id}>
              {gap > 0 && <div aria-hidden="true" style={{ height: gap * viewport.height }} />}
              {canMove(item) && movable.length > 1 ? (
                <SortableItem
                  id={item.id}
                  index={index}
                  total={items.length}
                  moving={!!drag?.ids.includes(item.id)}
                >
                  {(activator) =>
                    children(item, rowNumbers.get(item.id) ?? index, {
                      activator,
                      isSorting: !!drag
                    })
                  }
                </SortableItem>
              ) : (
                <div
                  role="listitem"
                  data-queue-id={item.id}
                  aria-setsize={items.length}
                  aria-posinset={index + 1}
                >
                  {children(item, index, { isSorting: !!drag })}
                </div>
              )}
            </Fragment>
          );
        })}
      </SortableContext>
      {createPortal(
        <DragOverlay className="pointer-events-none">
          {drag && activeIndex >= 0 && (
            <div inert className="relative bg-popover text-sm shadow-xl ring-1 ring-border">
              {children(items[activeIndex], rowNumbers.get(drag.id) ?? activeIndex, {
                isSorting: true
              })}
              {drag.ids.length > 1 && (
                <span className="absolute end-1 top-1 rounded-md bg-foreground px-2 text-xs text-background">
                  {drag.ids.length}
                </span>
              )}
            </div>
          )}
        </DragOverlay>,
        document.body
      )}
    </DndContext>
  );
}
