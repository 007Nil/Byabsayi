import type { ButtonHTMLAttributes } from 'react';

const VARIANTS = {
  primary: 'bg-marigold text-ink shadow-[0_3px_0_var(--color-marigold-deep)] not-disabled:hover:brightness-105 not-disabled:active:translate-y-0.5 not-disabled:active:shadow-none',
  secondary: 'border border-line bg-raised text-paper not-disabled:hover:bg-line',
  danger: 'bg-chilli text-white not-disabled:hover:brightness-110',
  quiet: 'text-soft underline underline-offset-4 not-disabled:hover:text-paper',
} as const;

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof VARIANTS;
}

export function Button({ variant = 'secondary', className = '', type = 'button', ...props }: Props) {
  return (
    <button
      type={type}
      className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 py-1.5 text-center leading-tight font-bold disabled:opacity-45 ${VARIANTS[variant]} ${className}`}
      {...props}
    />
  );
}

/** A square button that shows only an icon, so it must be given a label. */
export function IconButton({ label, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={`grid size-10 flex-none place-items-center rounded-lg text-soft hover:bg-raised hover:text-paper ${className}`}
      {...props}
    />
  );
}
