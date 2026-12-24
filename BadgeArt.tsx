import React from 'react';
import { BadgeDefinition } from '../types/domain';

export const BrandEmblem: React.FC<{ className?: string }> = ({ className = 'w-9 h-9' }) => (
  <svg
    viewBox="0 0 40 40"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <rect width="40" height="40" rx="10" fill="#0D3B2E" />
    <path
      d="M11 29V23H17V17H23V11H29V29H11Z"
      fill="#C59B42"
      fillOpacity="0.22"
    />
    <path
      d="M11 29H29M11 23H17V17H23V11H29"
      stroke="#D8B460"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="29" cy="11" r="2.2" fill="#F4E7C5" />
  </svg>
);

export const BadgeArt: React.FC<{
  tier: BadgeDefinition['tier'];
  earned: boolean;
  className?: string;
}> = ({ tier, earned, className = 'w-12 h-12' }) => {
  const palette = !earned
    ? { bg: '#F1F5F3', stroke: '#94A39D', inner: '#CBD5D0' }
    : tier === 'executive'
    ? { bg: '#0D3B2E', stroke: '#D8B460', inner: '#C59B42' }
    : tier === 'gold'
    ? { bg: '#FBF8EE', stroke: '#9E7826', inner: '#C59B42' }
    : { bg: '#E7F0EC', stroke: '#0D3B2E', inner: '#1A6550' };

  return (
    <svg
      viewBox="0 0 48 48"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <circle cx="24" cy="24" r="21" fill={palette.bg} stroke={palette.stroke} strokeWidth="1.5" />
      <polygon
        points="24,10 28.2,18.4 37.4,19.8 30.7,26.3 32.3,35.5 24,31.2 15.7,35.5 17.3,26.3 10.6,19.8 19.8,18.4"
        fill={earned ? palette.inner : 'none'}
        fillOpacity={earned ? (tier === 'executive' ? 0.95 : 0.25) : 0}
        stroke={palette.stroke}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
};
