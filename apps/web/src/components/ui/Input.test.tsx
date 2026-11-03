import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Field, Input } from './Input';

describe('Field', () => {
  it('labels the control and links the hint', () => {
    render(
      <Field label="Email" hint="We never share it.">
        {(field) => <Input {...field} />}
      </Field>,
    );
    const input = screen.getByRole('textbox', { name: 'Email' });

    expect(input).toHaveAccessibleDescription('We never share it.');
    expect(input).not.toHaveAttribute('aria-invalid');
  });

  it('marks the control invalid and announces the error', () => {
    render(
      <Field label="Email" hint="We never share it." error="Enter a valid email." required>
        {(field) => <Input {...field} />}
      </Field>,
    );
    const input = screen.getByRole('textbox', { name: 'Email' });

    expect(input).toBeInvalid();
    expect(input).toBeRequired();
    expect(input).toHaveAccessibleDescription('We never share it. Enter a valid email.');
  });
});
