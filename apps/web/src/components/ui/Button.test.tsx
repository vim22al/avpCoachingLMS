import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button, buttonClasses } from './Button';

describe('Button', () => {
  it('defaults to type="button" so it never submits forms by accident', () => {
    render(<Button>Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' })).toHaveAttribute('type', 'button');
  });

  it('is disabled and marked busy while loading', async () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        Save
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Save' });

    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('meets the 44px touch target on phones at every size (sm is compact only from sm up)', () => {
    for (const size of ['sm', 'md', 'lg'] as const) {
      const classes = buttonClasses('primary', size).split(' ');
      expect(
        classes.some((name) => name === 'h-11' || name === 'h-12'),
        size,
      ).toBe(true);
    }
    expect(buttonClasses('ghost', 'sm').split(' ')).toContain('sm:h-9');
  });
});
