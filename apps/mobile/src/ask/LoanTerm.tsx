import type { Ref } from 'react';
import { useState } from 'react';
import type { FieldView } from '../ui/jumpTo';
import type { Theme } from '../ui/theme';
import { termText } from './buyerHomes';
import { ChoiceField } from './ChoiceField';
import { FormRow, RowName, TextRow } from './FormRows';

const USUAL = ['30', '20', '15', '10'];
const OTHER = 'other';

/** How long the loan runs: the usual lengths to choose from, or years and months for any other. */
export function LoanTerm({ value, onChange, first, theme, view, problem, disabled, changed }: {
  value: string; onChange(term: string): void; first: boolean; theme: Theme; view?: Ref<FieldView>; problem?: string | null; disabled?: boolean; changed?: boolean;
}) {
  const [other, setOther] = useState(!!value && !USUAL.includes(value));
  const held = /^(\S*?)y (\S*)m$/.exec(value);
  const years = held ? held[1]! : value;
  const months = held ? held[2]! : '';
  const choices = [...USUAL.map(y => ({ value: y, label: `${y} years` })), { value: OTHER, label: 'Another length' }, ...(value || other ? [{ value: '', label: 'Not entered' }] : [])];
  return (
    <>
      <FormRow first={first} line theme={theme} view={view} problem={other ? null : problem}>
        <ChoiceField label="Loan term" row={<RowName grow theme={theme} label="Loan term" changed={changed} />} options={choices} chosen={other ? [OTHER] : value ? [value] : []} disabled={disabled}
          onToggle={picked => { setOther(picked === OTHER); onChange(picked === OTHER ? '' : picked); }} />
      </FormRow>
      {other ? (
        <>
          <TextRow first={false} theme={theme} short label="Years" name={<RowName theme={theme} label="Years" />} value={years} disabled={disabled} keyboard="number-pad" maxLength={2} problem={problem} onChange={y => onChange(termText(y, months))} />
          <TextRow first={false} theme={theme} short label="Months" name={<RowName theme={theme} label="Months" />} value={months} disabled={disabled} keyboard="number-pad" maxLength={2} onChange={m => onChange(termText(years, m))} />
        </>
      ) : null}
    </>
  );
}
