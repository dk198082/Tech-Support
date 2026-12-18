import { describe, expect, it } from 'vitest';
import {
  CASE_RESPONSIBILITY_PEOPLE, CUSTOMER_MARKER, assigneeLabel, classifyAssignee,
  isCustomerMarker, parseCaseTimestamp, resolveAssignedTo,
} from './responsibility';

describe('classifyAssignee', () => {
  it('treats both customer markers as customer', () => {
    expect(classifyAssignee('Customer')).toBe('customer');
    expect(classifyAssignee('Waiting on Customer')).toBe('customer');
    expect(classifyAssignee('  Waiting on Customer ')).toBe('customer');
  });
  it('recognises allowed people case-insensitively', () => {
    expect(CASE_RESPONSIBILITY_PEOPLE).toHaveLength(9);
    expect(classifyAssignee('BBushey@TiniusOlsen.com')).toBe('person');
  });
  it('treats empty and Unassigned as unassigned', () => {
    expect(classifyAssignee('')).toBe('unassigned');
    expect(classifyAssignee(undefined)).toBe('unassigned');
    expect(classifyAssignee('Unassigned')).toBe('unassigned');
  });
  it('treats contact names, unknown emails and other markers as legacy', () => {
    expect(classifyAssignee('Jane Contact')).toBe('legacy');
    expect(classifyAssignee('someone@example.com')).toBe('legacy');
    expect(classifyAssignee('Waiting on Internal')).toBe('legacy');
  });
});

describe('resolveAssignedTo', () => {
  it('persists the canonical marker when Customer is newly chosen, never a name', () => {
    expect(resolveAssignedTo('customer', '', 'bbushey@tiniusolsen.com')).toBe(CUSTOMER_MARKER);
    expect(resolveAssignedTo('customer', '', 'Jane Contact')).toBe(CUSTOMER_MARKER);
    expect(resolveAssignedTo('customer', '', 'Unassigned')).toBe('Waiting on Customer');
  });
  it('retains an existing customer marker verbatim', () => {
    expect(resolveAssignedTo('customer', '', 'Customer')).toBe('Customer');
    expect(resolveAssignedTo('customer', '', 'Waiting on Customer')).toBe('Waiting on Customer');
  });
  it('retains legacy assignments unchanged', () => {
    expect(resolveAssignedTo('legacy', '', 'someone@example.com')).toBe('someone@example.com');
  });
  it('maps person and unassigned modes', () => {
    expect(resolveAssignedTo('person', 'scamp@tiniusolsen.com', 'Customer')).toBe('scamp@tiniusolsen.com');
    expect(resolveAssignedTo('unassigned', '', '')).toBe('Unassigned');
    expect(resolveAssignedTo('unassigned', '', 'Customer')).toBe('Unassigned');
  });
});

describe('labels and markers', () => {
  it('labels both markers as Customer and people by name', () => {
    expect(assigneeLabel('Customer')).toBe('Customer');
    expect(assigneeLabel('Waiting on Customer')).toBe('Customer');
    expect(assigneeLabel('mkiser@tiniusolsen.com')).toBe('Kiser, Mike');
    expect(isCustomerMarker('Waiting on Internal')).toBe(false);
  });
});

describe('parseCaseTimestamp', () => {
  it('parses ISO and stored display formats', () => {
    expect(parseCaseTimestamp('2026-08-18T09:00:00.000Z')?.toISOString()).toBe('2026-08-18T09:00:00.000Z');
    expect(parseCaseTimestamp('2026-08-18 09:30')?.getHours()).toBe(9);
    expect(parseCaseTimestamp('18/08/2026 14:05')?.getMonth()).toBe(7);
    expect(parseCaseTimestamp('not a date')).toBeNull();
    expect(parseCaseTimestamp('')).toBeNull();
  });
});
