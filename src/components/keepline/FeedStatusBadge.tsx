import React from 'react';
import type { MarketFeedStatus } from '../../server/types';

interface FeedStatusBadgeProps {
  status: MarketFeedStatus;
  compact?: boolean;
}

const STATUS_STYLES: Record<
  MarketFeedStatus,
  { dot: string; text: string; label: string }
> = {
  LIVE: {
    dot: 'bg-emerald-400',
    text: 'text-emerald-300',
    label: 'LIVE',
  },
  DELAYED: {
    dot: 'bg-sky-400',
    text: 'text-sky-300',
    label: 'DELAYED',
  },
  'MARKET CLOSED': {
    dot: 'bg-amber-400/80',
    text: 'text-amber-200/90',
    label: 'MARKET CLOSED',
  },
  RECONNECTING: {
    dot: 'bg-amber-400',
    text: 'text-amber-300',
    label: 'RECONNECTING',
  },
  'STALE DATA': {
    dot: 'bg-orange-400',
    text: 'text-orange-300',
    label: 'STALE DATA',
  },
  DISCONNECTED: {
    dot: 'bg-red-400',
    text: 'text-red-300',
    label: 'DISCONNECTED',
  },
  'DATA UNAVAILABLE': {
    dot: 'bg-slate-500',
    text: 'text-slate-400',
    label: 'DATA UNAVAILABLE',
  },
};

export const FeedStatusBadge: React.FC<FeedStatusBadgeProps> = ({
  status,
  compact = false,
}) => {
  const cfg = STATUS_STYLES[status] ?? STATUS_STYLES['DATA UNAVAILABLE'];
  return (
    <span
      className={`inline-flex items-center gap-1.5 font-mono uppercase tracking-[0.12em] whitespace-nowrap shrink-0 ${
        compact ? 'text-[10px]' : 'text-[11px]'
      } ${cfg.text}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${cfg.dot}`} aria-hidden="true" />
      <span>{cfg.label}</span>
    </span>
  );
};
