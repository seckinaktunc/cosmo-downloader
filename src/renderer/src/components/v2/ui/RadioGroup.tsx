import * as React from 'react';
import { cn } from 'cn';
import { RadioGroup as RadioGroupPrimitive } from 'radix-ui';
import { Tooltip, TooltipContent, TooltipTrigger } from './Tooltip';

type RadioGroupItemControlProps = React.ComponentProps<typeof RadioGroupPrimitive.Item> & {
  'data-state'?: string;
};

function RadioGroupItemControl(props: RadioGroupItemControlProps): React.JSX.Element {
  const controlProps = { ...props };
  delete controlProps['data-state'];
  return <RadioGroupPrimitive.Item {...controlProps} />;
}

function RadioGroup({
  className,
  ...props
}: React.ComponentProps<typeof RadioGroupPrimitive.Root>): React.JSX.Element {
  return (
    <RadioGroupPrimitive.Root
      data-slot="radio-group"
      className={cn('grid w-full gap-2', className)}
      {...props}
    />
  );
}

function RadioGroupItem({
  className,
  tooltip,
  ...props
}: React.ComponentProps<typeof RadioGroupPrimitive.Item> & {
  tooltip?: React.ReactNode;
}): React.JSX.Element {
  const item = (
    <RadioGroupItemControl
      data-slot="radio-group-item"
      className={cn(
        'group/radio-group-item peer relative flex aspect-square size-4 shrink-0 rounded-full border border-input outline-none group-has-[:focus-visible]/field-label:ring-0 group-has-[:focus-visible]/field-label:not-data-[state=checked]:border-input after:absolute after:-inset-x-3 after:-inset-y-2 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:bg-input/30 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 data-[state=checked]:bg-foreground/25 dark:data-[state=checked]:bg-foreground/25',
        className
      )}
      {...props}
    >
      <RadioGroupPrimitive.Indicator
        data-slot="radio-group-indicator"
        className="flex size-4 items-center justify-center"
      >
        <span className="absolute top-1/2 left-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary" />
      </RadioGroupPrimitive.Indicator>
    </RadioGroupItemControl>
  );

  if (tooltip == null || tooltip === false || tooltip === '') {
    return item;
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>{item}</TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  );
}

export { RadioGroup, RadioGroupItem };
