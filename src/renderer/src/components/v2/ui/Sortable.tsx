import { useState, type ReactNode } from 'react';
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
import { Button } from './Button';
import { Icon } from './Icon';

const vertical: Modifier = ({ transform }) => ({ ...transform, x: 0 });

type SortableItemProps = {
  id: string;
  label: string;
  moving: boolean;
  children: (handle: ReactNode) => ReactNode;
};

function SortableItem({ id, label, moving, children }: SortableItemProps): React.JSX.Element {
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition } =
    useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      role="listitem"
      data-slot="sortable-item"
      data-dragging={moving || undefined}
      className={moving ? 'opacity-25' : undefined}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      {children(
        <Button
          {...attributes}
          {...listeners}
          ref={setActivatorNodeRef}
          type="button"
          variant="ghost"
          size="icon-xs"
          icon="grip"
          aria-label={label}
          className="h-full w-5 cursor-grab touch-none text-muted-foreground hover:bg-foreground/10 active:cursor-grabbing [&_svg]:size-4"
        />
      )}
    </div>
  );
}

type SortableProps<T> = {
  items: T[];
  selectedIds: Set<string>;
  canMove: (item: T) => boolean;
  handleLabel: (item: T) => string;
  previewMove: (items: T[], ids: string[], target: number) => T[] | null;
  onMove: (ids: string[], target: number) => Promise<void>;
  children: (item: T, index: number, handle: ReactNode) => ReactNode;
};

type Drag = { id: string; ids: string[]; over: string };

export function Sortable<T extends { id: string }>({
  items,
  selectedIds,
  canMove,
  handleLabel,
  previewMove,
  onMove,
  children
}: SortableProps<T>): React.JSX.Element {
  const [drag, setDrag] = useState<Drag | null>(null);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const movable = items.filter(canMove).map((item) => item.id);
  const activeIndex = items.findIndex((item) => item.id === drag?.id);
  const target = items.findIndex((item) => item.id === drag?.over);
  const preview = drag && previewMove(items, drag.ids, target);

  // Use the same positions as the saved order, including gaps left by fixed rows.
  const positions = new Map(preview?.filter(canMove).map((item, index) => [item.id, index]));
  const rowNumbers = new Map(preview?.map((item, index) => [item.id, index]));
  const strategy: SortingStrategy = ({ rects, index }) => {
    const from = rects[index];
    const to = rects[positions.get(movable[index]) ?? index];
    if (!from || !to) return null;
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
        {items.map((item, index) =>
          canMove(item) && movable.length > 1 ? (
            <SortableItem
              key={item.id}
              id={item.id}
              label={handleLabel(item)}
              moving={!!drag?.ids.includes(item.id)}
            >
              {(handle) => children(item, rowNumbers.get(item.id) ?? index, handle)}
            </SortableItem>
          ) : (
            <div key={item.id} role="listitem">
              {children(item, index, <span className="w-5 shrink-0" />)}
            </div>
          )
        )}
      </SortableContext>
      {createPortal(
        <DragOverlay className="pointer-events-none">
          {drag && activeIndex >= 0 && (
            <div
              inert
              className="relative rounded-md bg-popover text-sm shadow-xl ring-1 ring-border"
            >
              {children(
                items[activeIndex],
                rowNumbers.get(drag.id) ?? activeIndex,
                <Icon name="grip" className="w-5 shrink-0" />
              )}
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
