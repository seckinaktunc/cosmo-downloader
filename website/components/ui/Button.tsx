"use client";

import type { ComponentProps } from "react";
import { Button as AppButton, type ButtonProps } from "@renderer/components/ui/Button";
import Icon, { type IconName } from "./Icon";

type SiteButtonProps = Pick<
  ButtonProps,
  "variant" | "size" | "label" | "tooltip" | "className"
> & {
  icon?: IconName;
  iconSize?: number;
} & (
    (ComponentProps<"button"> & { href?: never }) | (ComponentProps<"a"> & { href: string })
  );

// Preserve native links and the site's platform icons. The renderer owns
// button layout, focus, pressed states, sizing, variants and tooltips.
export function Button({
  className,
  variant,
  size,
  icon,
  iconSize,
  label,
  tooltip,
  children,
  ...props
}: SiteButtonProps) {
  const shared = { className, variant, size, tooltip, "data-cosmo-button": "" };
  const content = children ?? (
    <>
      {icon && (
        <span data-icon="inline-start" aria-hidden="true">
          <Icon name={icon} size={iconSize ?? (size === "icon" ? 20 : 16)} />
        </span>
      )}
      {label}
    </>
  );

  if (props.href !== undefined) {
    return (
      <AppButton asChild {...shared}>
        <a {...props} rel={props.target === "_blank" ? "noopener noreferrer" : props.rel}>
          {content}
        </a>
      </AppButton>
    );
  }
  return (
    <AppButton {...shared} type="button" {...props}>
      {content}
    </AppButton>
  );
}

export default Button;
