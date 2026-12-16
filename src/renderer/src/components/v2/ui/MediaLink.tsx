import { cn } from '@renderer/lib/utils';

type MediaLinkProps = {
  href?: string;
  className?: string;
  children: string | undefined;
};

export function MediaLink({ href, className, children }: MediaLinkProps): React.JSX.Element | null {
  if (!children) return null;
  if (!href || !/^https?:\/\//i.test(href) || !URL.canParse(href)) {
    return <span className={cn('select-text', className)}>{children}</span>;
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={cn('underline-offset-2 select-text hover:underline', className)}
    >
      {children}
    </a>
  );
}
