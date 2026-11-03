import { describe, expect, it } from 'vitest';
import { ApiError } from './api-client';
import { formLevelError } from './form-errors';

const validation = (details: { path: string; message: string }[]) =>
  new ApiError(400, 'VALIDATION_ERROR', 'Request validation failed', details);

describe('formLevelError', () => {
  it('is null without an error, or when every issue is shown next to a field', () => {
    expect(formLevelError(null, ['email'])).toBeNull();
    expect(
      formLevelError(validation([{ path: 'email', message: 'Enter a valid email' }]), ['email']),
    ).toBeNull();
  });

  it('shows a root-level issue', () => {
    const error = validation([{ path: '', message: 'Nothing to update' }]);
    expect(formLevelError(error, ['name', 'phone'])).toBe('Nothing to update');
  });

  it('shows an issue for a field the form does not render', () => {
    const error = validation([
      { path: 'name', message: 'Name is required' },
      { path: 'nickname', message: 'Unrecognized key' },
    ]);
    expect(formLevelError(error, ['name'])).toBe('Unrecognized key');
  });

  it('uses the error message for any other failure', () => {
    expect(formLevelError(new ApiError(500, 'INTERNAL_ERROR', 'Server error'), ['email'])).toBe(
      'Server error',
    );
  });
});
