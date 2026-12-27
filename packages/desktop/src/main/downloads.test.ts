import { join } from 'node:path';
import { expect, it, vi } from 'vitest';

vi.mock('electron', () => ({ app: {}, dialog: {}, shell: {} }));
const { freePath, isProgram } = await import('./downloads.ts');

it('never writes over a file', () => {
  const taken = new Set([join('d', 'a.pdf'), join('d', 'a (1).pdf')]);
  expect(freePath('d', 'a.pdf', (path) => taken.has(path))).toBe(join('d', 'a (2).pdf'));
  expect(freePath('d', 'b.pdf', () => false)).toBe(join('d', 'b.pdf'));
});

it('knows files that run when opened', () => {
  expect(isProgram('Setup.EXE')).toBe(true);
  expect(isProgram('invoice.pdf.js')).toBe(true);
  expect(isProgram('invoice.pdf')).toBe(false);
});
