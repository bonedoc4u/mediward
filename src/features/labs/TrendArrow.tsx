/**
 * TrendArrow — whether a lab value rose or fell since the previous result.
 * Always neutral: rising is bad for ESR and good for haemoglobin, so the
 * direction alone must never be coloured as better or worse.
 */
import React from 'react';
import { TrendingDown, TrendingUp, Minus } from 'lucide-react';

const TRENDS = {
  up:    { Icon: TrendingUp,   label: 'Higher than the previous result' },
  down:  { Icon: TrendingDown, label: 'Lower than the previous result' },
  equal: { Icon: Minus,        label: 'Same as the previous result' },
} as const;

export type Trend = keyof typeof TRENDS | 'none';

const TrendArrow: React.FC<{ trend: Trend }> = ({ trend }) => {
  if (trend === 'none') return null;
  const { Icon, label } = TRENDS[trend];
  return <Icon role="img" aria-label={label} className="w-3.5 h-3.5 inline text-ink-muted" />;
};

export default TrendArrow;
