/**
 * Pure, local-only state for the browser demo. No network, storage or host APIs.
 * All names, addresses (example.invalid) and serials are fictional sample data.
 */
export interface DemoCase {
  id: string; title: string; status: string; priority: string;
  account: string; contact: string; machine: string; serial: string;
  owner: string; assignedTo: string; nextActionBy: string; modifiedAt: string;
  summary: string; nextStep: string;
}
export interface DemoNote { at: string; text: string; assignedTo: string; nextActionBy: string }
export interface KbArticle { id: string; title: string; tags: string[]; solution: string }
export type Outcome = 'confirmed' | 'no-response';
export interface ResolveResult { outcome: Outcome; saveKb: boolean; sendNotice: boolean; summary: string }
export type Modal = null | 'kb' | 'resolve' | 'link';

export interface DemoState {
  linked: boolean;
  caseData: DemoCase;
  notes: DemoNote[];
  proposal: string;
  composeBody: string;
  inserted: number;
  modal: Modal;
  resolved: ResolveResult | null;
  /** Bumped on reset so keyed child forms (QuickCaseUpdate) remount clean. */
  epoch: number;
}

export const SAMPLE_MESSAGE = {
  subject: 'RE: Extensometer readings drifting on tensile frame',
  from: 'Marta Okonkwo <m.okonkwo@lab.example.invalid>',
  to: 'Tech Support <support@techdesk.example.invalid>',
  sent: 'Tue 10:42',
  body: [
    'Hello,',
    'After yesterday\'s recalibration the extensometer on our frame (SN DEMO-24-118307) still drifts about 0.3% across a 20-minute hold. Load readings look stable.',
    'We have a batch of specimens due Friday. Could someone advise whether this is a cable issue or the gauge itself?',
    'Thanks,\nMarta Okonkwo\nMaterials Lab, Halverson Polymers (sample)',
  ].join('\n\n'),
};

export const SAMPLE_PEOPLE = [
  { name: 'Jonas Reyes (sample)', email: 'jonas.reyes@techdesk.example.invalid', value: 'jonas.reyes@techdesk.example.invalid' },
  { name: 'Alex Chen (sample)', email: 'alex.chen@techdesk.example.invalid', value: 'alex.chen@techdesk.example.invalid' },
];

export const SAMPLE_CASE: DemoCase = {
  id: 'DEMO-4821', title: 'Extensometer drift during hold after recalibration',
  status: 'In Progress', priority: 'High',
  account: 'Halverson Polymers (sample)', contact: 'Marta Okonkwo',
  machine: 'Sample 50 kN tensile frame', serial: 'DEMO-24-118307',
  owner: 'jonas.reyes@techdesk.example.invalid', assignedTo: 'jonas.reyes@techdesk.example.invalid',
  nextActionBy: '2030-03-14T09:00:00.000Z', modifiedAt: '2030-03-12T10:44:00.000Z',
  summary: 'Customer reports ~0.3% strain drift during a 20 minute hold after recalibration. Load channel stable. Suspect cable shielding or gauge seating.',
  nextStep: 'Ask for a drift log with the extensometer cable re-routed away from the drive motor.',
};

export const SAMPLE_PROPOSAL = `Hi Marta,

Thanks for the details. Since the load channel is stable, the drift most likely comes from the extensometer signal path rather than the gauge itself.

Could you re-route the extensometer cable away from the drive motor housing, then run one 20-minute hold and send us the exported drift log? If the drift persists, we will arrange a replacement cable before Friday.

Best regards,
Jonas`;

export const KB_ARTICLES: KbArticle[] = [
  { id: 'KB-DEMO-112', title: 'Strain drift caused by unshielded extensometer cable', tags: ['extensometer', 'drift', 'cable', 'noise'],
    solution: 'Route the extensometer cable at least 15 cm from the drive motor and confirm the shield is grounded at the controller end. Re-zero, then repeat the hold test.' },
  { id: 'KB-DEMO-087', title: 'Knife-edge seating check after recalibration', tags: ['extensometer', 'calibration', 'seating'],
    solution: 'Inspect the knife edges for wear and re-seat with the clip springs fully engaged. A worn edge can slip slowly under hold.' },
  { id: 'KB-DEMO-203', title: 'Load cell zero offset after firmware update', tags: ['load cell', 'firmware', 'zero'],
    solution: 'Run the load cell auto-zero with no specimen gripped, then save the controller profile.' },
];

export const LINK_CANDIDATES = [
  { id: 'DEMO-4821', title: SAMPLE_CASE.title },
];

export function initialDemoState(epoch = 0): DemoState {
  return {
    linked: true, caseData: { ...SAMPLE_CASE }, notes: [], proposal: SAMPLE_PROPOSAL,
    composeBody: '', inserted: 0, modal: null, resolved: null, epoch,
  };
}

export function searchKb(q: string, list: KbArticle[] = KB_ARTICLES): KbArticle[] {
  const t = q.trim().toLowerCase();
  if (!t) return list;
  return list.filter((a) => `${a.id} ${a.title} ${a.tags.join(' ')}`.toLowerCase().includes(t));
}

export type DemoAction =
  | { type: 'reset' }
  | { type: 'open'; modal: Exclude<Modal, null> }
  | { type: 'close' }
  | { type: 'quickSave'; assignedTo: string; nextActionBy: string; note?: string; at: string }
  | { type: 'editProposal'; text: string }
  | { type: 'insertProposal' }
  | { type: 'useKb'; article: KbArticle }
  | { type: 'resolve'; outcome: Outcome; saveKb: boolean; sendNotice: boolean }
  | { type: 'unlink' }
  | { type: 'link'; id: string; title: string };

export function demoReducer(s: DemoState, a: DemoAction): DemoState {
  switch (a.type) {
    case 'reset': return initialDemoState(s.epoch + 1);
    case 'open': return { ...s, modal: a.modal };
    case 'close': return { ...s, modal: null };
    case 'quickSave': return {
      ...s,
      caseData: { ...s.caseData, assignedTo: a.assignedTo, nextActionBy: a.nextActionBy, modifiedAt: a.at },
      notes: a.note ? [{ at: a.at, text: a.note, assignedTo: a.assignedTo, nextActionBy: a.nextActionBy }, ...s.notes] : s.notes,
    };
    case 'editProposal': return { ...s, proposal: a.text };
    case 'insertProposal': {
      const text = s.proposal.trim();
      if (!text) return s;
      return { ...s, composeBody: s.composeBody ? `${s.composeBody}\n\n${text}` : text, inserted: s.inserted + 1 };
    }
    case 'useKb': {
      const add = `Suggested fix (${a.article.id}): ${a.article.solution}`;
      return { ...s, proposal: s.proposal.trim() ? `${s.proposal.trimEnd()}\n\n${add}` : add, modal: null };
    }
    case 'resolve': {
      if (s.resolved) return s;
      const summary = a.outcome === 'confirmed'
        ? 'Customer confirmed the fix. Case marked Closed (sample).'
        : 'Case marked Pending Resolution (sample). In the live workflow, it closes after seven days without further activity.';
      return {
        ...s, modal: null,
        caseData: { ...s.caseData, status: a.outcome === 'confirmed' ? 'Closed' : 'Pending Resolution' },
        resolved: { outcome: a.outcome, saveKb: a.saveKb, sendNotice: a.sendNotice, summary },
      };
    }
    case 'unlink': return { ...s, linked: false, modal: null };
    case 'link': return { ...s, linked: true, modal: null, caseData: { ...s.caseData, id: a.id, title: a.title } };
  }
}
