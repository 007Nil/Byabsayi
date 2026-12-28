import type { ReactNode } from 'react';

/** Column of text and buttons shared by every action state. */
export const Panel = ({ children }: { children: ReactNode }) => (
  <div className="flex w-full max-w-md flex-none flex-col gap-2 text-center @2xl/board:gap-3">{children}</div>
);

export const Heading = ({ children }: { children: ReactNode }) => (
  <h3 className="truncate font-display text-xl leading-tight font-bold @2xl/board:text-3xl">{children}</h3>
);

export const Detail = ({ children }: { children: ReactNode }) => (
  <p className="tabular text-xs leading-snug text-soft @min-[21.5rem]/board:text-sm @2xl/board:text-lg">{children}</p>
);
