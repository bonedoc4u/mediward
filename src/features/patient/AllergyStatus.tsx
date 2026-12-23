/**
 * AllergyStatus — the allergy answer, in the same words on every screen. It
 * always shows something: a blank could mean "none", "not asked" or "lost".
 * Red is only for a real allergy (one of the two things in the app allowed to
 * be red; the other is a patient marked Critical).
 *
 *  - banner: full-width strip under the patient's identity
 *  - line:   one line inside a card, row or header
 */
import React from 'react';
import { AlertTriangle, CircleHelp } from 'lucide-react';
import { allergyAnswer, allergyText, type AllergyRecord } from './allergyAnswer';

const TEXT = {
  has: 'font-bold text-vital-critical-fg',
  none: 'text-ink-muted',
  not_asked: 'font-semibold text-vital-warning-fg',
} as const;

const BANNER = {
  has: 'bg-vital-critical-surface border-vital-critical-border',
  none: 'bg-surface-card border-line',
  not_asked: 'bg-vital-warning-surface border-vital-warning-border',
} as const;

interface Props {
  patient: AllergyRecord;
  variant?: 'banner' | 'line';
  /** Cut to one line with "…", for rows with a fixed height. */
  truncate?: boolean;
  className?: string;
}

const AllergyStatus: React.FC<Props> = ({ patient, variant = 'line', truncate, className = '' }) => {
  const answer = allergyAnswer(patient);
  const Icon = answer === 'has' ? AlertTriangle : answer === 'not_asked' ? CircleHelp : null;
  const shape = variant === 'banner' ? `px-3 py-2 border-b text-sm select-text ${BANNER[answer]}` : '';
  // A span, not a paragraph: cards and rows are buttons.
  return (
    <span role="note" className={`flex items-start gap-1.5 min-w-0 ${TEXT[answer]} ${shape} ${className}`}>
      {Icon && <Icon className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />}
      <span className={truncate ? 'truncate' : 'break-words min-w-0'}>{allergyText(patient)}</span>
    </span>
  );
};

export default AllergyStatus;
