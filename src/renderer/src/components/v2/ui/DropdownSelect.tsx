'use client';

import type { ComponentProps, ReactNode } from 'react';
import { cn } from 'cn';
import { useDirection } from '@/src/components/v2/layout/DirectionProvider';
import { Button } from './Button';
import { Icon } from './Icon';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from './DropdownMenu';

export type DropdownOption = {
  value: string;
  label: string;
  icon?: ReactNode;
  selectedLabel?: string;
  disabled?: boolean;
};

type DropdownSelectProps = Omit<ComponentProps<'button'>, 'value' | 'onChange' | 'children'> & {
  value: string;
  onValueChange: (value: string) => void;
  options: readonly DropdownOption[];
  placeholder?: string;
};

// Single-choice form fields use the app's DropdownMenu, never a native select.
// Radio items supply selection semantics, arrow-key navigation and typeahead.
export function DropdownSelect({
  value,
  onValueChange,
  options,
  placeholder = 'Choose an option',
  className,
  disabled,
  ...props
}: DropdownSelectProps): React.JSX.Element {
  const direction = useDirection();
  const selected = options.find((option) => option.value === value);
  return (
    <DropdownMenu dir={direction}>
      <DropdownMenuTrigger asChild>
        <Button
          {...props}
          type="button"
          variant="outline"
          disabled={disabled || !options.length}
          className={cn(
            'h-10 w-full min-w-0 border-input font-normal [&>[data-slot=button-content]]:w-full',
            !selected && 'text-muted-foreground',
            className
          )}
        >
          {!selected?.selectedLabel && selected?.icon}
          <span className="min-w-0 flex-1 truncate text-start">
            {selected?.selectedLabel ?? selected?.label ?? placeholder}
          </span>
          <Icon name="chevronDown" className="size-4 opacity-50" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="max-h-72 min-w-48 max-w-[calc(100vw-2rem)]">
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => {
            if (!disabled && options.some((option) => option.value === next && !option.disabled))
              onValueChange(next);
          }}
        >
          {options.map((option) => (
            <DropdownMenuRadioItem
              key={option.value}
              value={option.value}
              textValue={option.label}
              disabled={option.disabled}
            >
              {option.icon}
              {option.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
