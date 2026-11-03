import { describe, expect, it } from 'vitest';
import { loginPathFor, safeNextPath } from './safe-next';

describe('safeNextPath', () => {
  it.each([
    ['/dashboard', '/dashboard'],
    ['/dashboard/courses?tab=active#top', '/dashboard/courses?tab=active#top'],
    ['/admin/../dashboard', '/dashboard'],
    ['/courses/intro%20to%20react', '/courses/intro%20to%20react'],
  ])('accepts the in-app path %s', (input, expected) => {
    expect(safeNextPath(input)).toBe(expected);
  });

  it.each([
    ['//evil.com', 'protocol-relative URL'],
    ['//evil.com/dashboard', 'protocol-relative URL with a path'],
    ['https://evil.com', 'absolute URL'],
    ['http://localhost:5173/dashboard', 'absolute URL to this site'],
    ['javascript:alert(1)', 'javascript: URL'],
    ['JaVaScRiPt:alert(1)', 'mixed-case javascript: URL'],
    ['data:text/html,<script>alert(1)</script>', 'data: URL'],
    ['/\\evil.com', 'backslash that browsers treat as a slash'],
    ['\\\\evil.com', 'leading backslashes'],
    ['/\t/evil.com', 'tab that URL parsers strip'],
    ['/\n/evil.com', 'newline that URL parsers strip'],
    ['/.//evil.com', 'dot segment that normalises to a protocol-relative path'],
    ['/a/..//evil.com', 'parent segment that normalises to a protocol-relative path'],
    ['/%2e//evil.com', 'encoded dot segment that normalises to a protocol-relative path'],
    ['dashboard', 'relative path'],
    ['', 'empty string'],
    [null, 'missing value'],
    [`/${'a'.repeat(3000)}`, 'very long value'],
  ])('rejects %j (%s)', (input, _reason) => {
    expect(safeNextPath(input)).toBeNull();
  });
});

describe('loginPathFor', () => {
  it('encodes the page to return to', () => {
    expect(loginPathFor('/dashboard/courses?x=1')).toBe(
      '/login?next=%2Fdashboard%2Fcourses%3Fx%3D1',
    );
  });

  it('leaves out an unsafe or trivial next', () => {
    expect(loginPathFor('//evil.com')).toBe('/login');
    expect(loginPathFor('/')).toBe('/login');
  });
});
