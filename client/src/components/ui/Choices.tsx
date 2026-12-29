import type { ReactNode } from 'react';

export function Choices({ legend, className, children }: { legend: string; className: string; children: ReactNode }) {
  return (
    <fieldset>
      <legend className="font-bold sm:mb-1">{legend}</legend>
      <div className={`grid gap-1.5 ${className}`}>{children}</div>
    </fieldset>
  );
}

interface ChoiceProps {
  name: string;
  /** Needed when the content is only a picture. */
  label?: string;
  checked: boolean;
  disabled?: boolean;
  onSelect: () => void;
  children: ReactNode;
}

/** A real radio button, so arrow keys and screen readers work, drawn as a tile. */
export function Choice({ name, label, checked, disabled = false, onSelect, children }: ChoiceProps) {
  return (
    <label
      title={label}
      className="grid min-h-11 cursor-pointer place-items-center rounded-lg border-2 border-line bg-panel font-bold has-checked:border-marigold has-checked:bg-raised has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-marigold has-disabled:cursor-not-allowed has-disabled:opacity-25"
    >
      <input type="radio" name={name} aria-label={label} checked={checked} disabled={disabled} onChange={onSelect} className="sr-only" />
      {children}
    </label>
  );
}
