'use client';

import * as React from 'react';
import { Direction } from 'radix-ui';

function DirectionProvider({
  dir,
  direction,
  children
}: React.ComponentProps<typeof Direction.DirectionProvider> & {
  direction?: React.ComponentProps<typeof Direction.DirectionProvider>['dir'];
}): React.JSX.Element {
  return (
    <Direction.DirectionProvider dir={direction ?? dir}>{children}</Direction.DirectionProvider>
  );
}

const useDirection = Direction.useDirection;

// eslint-disable-next-line react-refresh/only-export-components
export { DirectionProvider, useDirection };
