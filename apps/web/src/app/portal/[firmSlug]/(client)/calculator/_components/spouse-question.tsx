'use client';

import { Radio } from '@firmivra/ui';
import type { SpouseItemizes } from './mfs-spouse';

/** Client Portal Review 3 R14: the same Yes / No / Unsure question on every calculator. */
const ANSWERS = [
  ['YES', 'Yes'],
  ['NO', 'No'],
  ['UNSURE', 'Unsure'],
] as const;

export function SpouseItemizesQuestion({
  value,
  onChange,
}: {
  value: SpouseItemizes;
  onChange: (next: SpouseItemizes) => void;
}) {
  return (
    <fieldset className="flex flex-row flex-wrap gap-x-6">
      <legend className="text-sm font-medium text-text">
        Will your spouse itemize deductions?
      </legend>
      {ANSWERS.map(([answer, label]) => (
        <Radio
          key={answer}
          name="mfs-spouse"
          label={label}
          className="[&>input]:accent-navigation"
          checked={value === answer}
          onChange={() => onChange(answer)}
        />
      ))}
    </fieldset>
  );
}
