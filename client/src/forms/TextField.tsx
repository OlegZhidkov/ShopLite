import { useId, type HTMLInputAutoCompleteAttribute } from 'react';

export interface TextFieldProps {
  readonly label: string;
  readonly name: string;
  readonly type: 'text' | 'email' | 'password';
  readonly autoComplete: HTMLInputAutoCompleteAttribute;
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** Id of the element describing this field's error, when the error belongs to it. */
  readonly errorId?: string | undefined;
}

/**
 * A labelled input. `required` marks the field for assistive technology;
 * the form uses noValidate, so the server remains the only validator.
 */
export function TextField({ label, name, type, autoComplete, value, onChange, errorId }: TextFieldProps) {
  const id = useId();
  const invalid = errorId !== undefined;

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        name={name}
        type={type}
        autoComplete={autoComplete}
        required
        value={value}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={errorId}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </div>
  );
}
