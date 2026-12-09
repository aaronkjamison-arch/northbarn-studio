import React from 'react';

export interface SkipLinkProps {
  targetId: string;
  label?: string;
}

/**
 * Shared WCAG 2.4.1 skip link. Visually hidden at rest via `sr-only` and
 * revealed on `:focus-visible` as a high-contrast floating amber bar.
 * Programmatically moves focus to `<main tabIndex={-1}>` on activation so
 * Chrome, Firefox, and Safari/WebKit all reliably focus the target landmark.
 */
export function SkipLink({
  targetId,
  label = 'Skip to main content',
}: SkipLinkProps) {
  const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    const target = document.getElementById(targetId);
    if (!target) return;
    e.preventDefault();
    if (!target.hasAttribute('tabindex')) {
      target.setAttribute('tabindex', '-1');
    }
    target.focus();
    if (typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ block: 'start' });
    }
  };

  return (
    <a
      href={`#${targetId}`}
      onClick={handleClick}
      className="sr-only focus:not-sr-only focus-visible:not-sr-only focus:fixed! focus-visible:fixed! focus:top-2! focus:left-3! focus-visible:top-2! focus-visible:left-3! focus:px-3.5! focus:py-2! focus-visible:px-3.5! focus-visible:py-2! z-50 inline-flex items-center rounded-lg bg-[#F59E0B] text-[#09090B] text-xs font-bold tracking-tight shadow-lg ring-2 ring-[#38BDF8] ring-offset-2 ring-offset-[#09090B] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F59E0B]"
    >
      {label}
    </a>
  );
}
