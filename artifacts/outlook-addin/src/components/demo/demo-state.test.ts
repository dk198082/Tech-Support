import { describe, expect, it } from 'vitest';
import { KB_ARTICLES, SAMPLE_CASE, demoReducer, initialDemoState, searchKb } from './demo-state';

describe('demo state', () => {
  it('reset restores the full initial state and bumps epoch', () => {
    let s = initialDemoState();
    s = demoReducer(s, { type: 'quickSave', assignedTo: 'Unassigned', nextActionBy: '', note: 'x', at: 't' });
    s = demoReducer(s, { type: 'editProposal', text: 'Edited' });
    s = demoReducer(s, { type: 'insertProposal' });
    s = demoReducer(s, { type: 'resolve', outcome: 'confirmed', saveKb: true, sendNotice: true });
    s = demoReducer(s, { type: 'open', modal: 'kb' });
    const r = demoReducer(s, { type: 'reset' });
    expect(r).toEqual({ ...initialDemoState(), epoch: s.epoch + 1 });
    expect(r.caseData).toEqual(SAMPLE_CASE);
  });

  it('insert only adds reviewed proposal text to the local compose body', () => {
    let s = demoReducer(initialDemoState(), { type: 'editProposal', text: '  Reviewed reply  ' });
    expect(s.composeBody).toBe('');
    s = demoReducer(s, { type: 'insertProposal' });
    expect(s.composeBody).toBe('Reviewed reply');
    expect(s.inserted).toBe(1);
    const empty = demoReducer(demoReducer(s, { type: 'editProposal', text: ' ' }), { type: 'insertProposal' });
    expect(empty.inserted).toBe(1);
  });

  it('KB use appends solution to draft and closes modal', () => {
    let s = demoReducer(initialDemoState(), { type: 'open', modal: 'kb' });
    s = demoReducer(s, { type: 'useKb', article: KB_ARTICLES[0] });
    expect(s.modal).toBeNull();
    expect(s.proposal).toContain(KB_ARTICLES[0].solution);
    expect(searchKb('cable').map((a) => a.id)).toEqual(['KB-DEMO-112']);
  });

  it('resolution sets local status per outcome and only once', () => {
    const a = demoReducer(initialDemoState(), { type: 'resolve', outcome: 'no-response', saveKb: false, sendNotice: true });
    expect(a.caseData.status).toBe('Pending Resolution');
    expect(a.resolved).toMatchObject({ outcome: 'no-response', saveKb: false, sendNotice: true });
    const b = demoReducer(a, { type: 'resolve', outcome: 'confirmed', saveKb: true, sendNotice: true });
    expect(b).toBe(a);
  });

  it('cancel (close) changes nothing but the modal', () => {
    const s = demoReducer(initialDemoState(), { type: 'open', modal: 'resolve' });
    expect(demoReducer(s, { type: 'close' })).toEqual(initialDemoState());
  });
});
