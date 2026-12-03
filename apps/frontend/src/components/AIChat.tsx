'use client';

import { CSSProperties, useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { MessageCircle, Sparkles } from 'lucide-react';
import { resolveRouteAskContext, type RouteAskContext } from '@/features/ask/routeContext';
import { resolveDashboardBackHref } from '@/lib/navigation/backNavigation';
import { beginAskOpenMeasurement } from '@/features/ask/interactionPerformance';

// BICC-UX-007: the workspace is loaded only when the launcher opens, so non-Ask dashboard pages do not pay for it. The launch
// context (question, surface, capability, back target, route context) lives in this component's state and survives the load.
const AskWorkspace = dynamic(() => import('@/components/ask/AskWorkspace').then((module) => module.AskWorkspace), {
  ssr: false,
  loading: () => <div className="grid h-full place-items-center text-sm text-slate-500" role="status">Opening Ask Cozy…</div>,
});

const FOCUSABLE_SELECTOR = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function AIChat() {
  const [isOpen, setIsOpen] = useState(false);
  const [initialQuestion, setInitialQuestion] = useState('');
  const [launchSurface, setLaunchSurface] = useState('');
  const [launchCapabilityId, setLaunchCapabilityId] = useState('');
  const [backTo, setBackTo] = useState('');
  // UX-10: the page the panel was opened from, captured at open time so navigating while it is open does not change what it offers.
  const [routeContext, setRouteContext] = useState<RouteAskContext | null>(null);
  const [hasPendingWork, setHasPendingWork] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [viewportHeight, setViewportHeight] = useState<number | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const confirmDialogRef = useRef<HTMLDivElement>(null);
  const keepWorkingRef = useRef<HTMLButtonElement>(null);
  const wasConfirmingRef = useRef(false);

  // Moves focus into the "Close Ask Cozy?" overlay when it appears (it
  // previously gave screen-reader users no cue it had opened), defaulting
  // to the non-destructive "Keep working" control rather than the first
  // DOM control, which happens to be the one that discards pending work.
  // Returns focus to the workspace header's single Close button when the overlay is
  // dismissed via "Keep working"; on the full-close path this is a no-op
  // since the panel (and this ref) has already unmounted by then, and
  // close() already restores focus to the launcher itself.
  useEffect(() => {
    if (confirmClose) keepWorkingRef.current?.focus();
    else if (wasConfirmingRef.current) dialogRef.current?.querySelector<HTMLElement>('[data-ask-panel-close]')?.focus();
    wasConfirmingRef.current = confirmClose;
  }, [confirmClose]);

  // On the mobile full-screen sheet (the desktop floating panel below sets
  // its own fixed lg: height and is unaffected), the layout viewport
  // ("100%"/h-full here) commonly does not shrink when the on-screen
  // keyboard opens, so a fixed-height sheet can end up with its composer
  // covered by the keyboard instead of resized above it. Track the actual
  // visual viewport height and drive the sheet's height from it; falls
  // back to 100% (the existing h-full behavior) when unsupported or closed.
  useEffect(() => {
    if (!isOpen || typeof window === 'undefined' || !window.visualViewport) return;
    const vv = window.visualViewport;
    const update = () => setViewportHeight(vv.height);
    update();
    vv.addEventListener('resize', update);
    return () => {
      vv.removeEventListener('resize', update);
      setViewportHeight(null);
    };
  }, [isOpen]);

  const close = useCallback(() => {
    setConfirmClose(false);
    setIsOpen(false);
    window.setTimeout(() => triggerRef.current?.focus(), 0);
  }, []);
  const requestClose = useCallback(() => {
    if (hasPendingWork) setConfirmClose(true);
    else close();
  }, [close, hasPendingWork]);

  useEffect(() => {
    const open = (event: Event) => {
      const detail = event instanceof CustomEvent ? event.detail : undefined;
      const question = typeof detail?.question === 'string' ? detail.question : '';
      const surface = typeof detail?.surface === 'string' ? detail.surface : '';
      const capabilityId = typeof detail?.capabilityId === 'string' ? detail.capabilityId : '';
      const currentLocation = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      const requestedBackTo = typeof detail?.backTo === 'string' ? detail.backTo : currentLocation;
      setInitialQuestion(question);
      setLaunchSurface(surface);
      setLaunchCapabilityId(capabilityId);
      setBackTo(resolveDashboardBackHref(requestedBackTo, currentLocation));
      // Only a plain open offers the page's starter; an open that already carries a question, surface or capability has its own purpose.
      setRouteContext(question || surface || capabilityId ? null : resolveRouteAskContext(window.location.pathname));
      beginAskOpenMeasurement();
      setIsOpen(true);
    };
    window.addEventListener('cozy-chat-open', open);
    return () => window.removeEventListener('cozy-chat-open', open);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyboard = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); requestClose(); return; }
      if (event.key !== 'Tab') return;
      // While the close-confirmation overlay is open, trap Tab to just its
      // own two controls -- previously the trap always scoped to the
      // whole panel, so Tab/Shift+Tab kept cycling through the underlying
      // composer/thumbs/etc. controls still visually present beneath it.
      const trapRoot = confirmClose ? confirmDialogRef.current : dialogRef.current;
      if (!trapRoot) return;
      const focusable = [...trapRoot.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)];
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', handleKeyboard);
    return () => document.removeEventListener('keydown', handleKeyboard);
  }, [isOpen, requestClose, confirmClose]);

  return (
    <>
      {!isOpen && (
        <button
          type="button"
          ref={triggerRef}
          onClick={() => { setInitialQuestion(''); setLaunchSurface(''); setLaunchCapabilityId(''); setBackTo(`${window.location.pathname}${window.location.search}${window.location.hash}`); setRouteContext(resolveRouteAskContext(window.location.pathname)); beginAskOpenMeasurement(); setIsOpen(true); }}
          aria-label="Open Ask Cozy"
          className="fixed bottom-[calc(env(safe-area-inset-bottom)+5rem)] right-4 z-40 flex h-14 items-center gap-2 rounded-full bg-teal-700 px-5 font-semibold text-white shadow-[0_18px_45px_-15px_rgba(15,118,110,0.8)] transition hover:bg-teal-800 lg:bottom-6 lg:right-6"
        >
          <Sparkles className="h-5 w-5" /><span className="hidden sm:inline">Ask Cozy</span><MessageCircle className="h-5 w-5 sm:hidden" />
        </button>
      )}
      {isOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/30 backdrop-blur-[2px] lg:flex lg:items-end lg:justify-end lg:p-6" role="dialog" aria-modal="true" aria-label="Ask Cozy">
          {/* A pointer-only backdrop: Escape and the header Close button are the keyboard and assistive routes, so this is not a second named close control. */}
          <div className="absolute inset-0 cursor-default" aria-hidden="true" onClick={requestClose} />
          <div
            ref={dialogRef}
            style={viewportHeight != null ? ({ '--ask-viewport-height': `${viewportHeight}px` } as CSSProperties) : undefined}
            className="relative h-[var(--ask-viewport-height,100%)] w-full overflow-hidden bg-white shadow-2xl lg:h-[min(780px,calc(100vh-3rem))] lg:w-[560px] lg:rounded-[28px] lg:border lg:border-slate-200"
          >
            <AskWorkspace mode="panel" onClose={requestClose} onPendingStateChange={setHasPendingWork} initialQuestion={initialQuestion} initialBackTo={backTo} launchSurface={launchSurface} launchCapabilityId={launchCapabilityId} routeContext={routeContext} />
            {confirmClose && <div ref={confirmDialogRef} className="absolute inset-x-4 top-16 z-30 rounded-2xl border border-amber-200 bg-white p-4 shadow-xl" role="alertdialog" aria-modal="true" aria-labelledby="ask-close-title"><h2 id="ask-close-title" className="font-semibold text-slate-950">Close Ask Cozy?</h2><p className="mt-1 text-sm text-slate-600">Your typed and inline-capture drafts are saved on this device. Any unconfirmed action will remain pending.</p><div className="mt-4 flex gap-2"><button type="button" onClick={close} className="min-h-10 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white">Close</button><button ref={keepWorkingRef} type="button" onClick={() => setConfirmClose(false)} className="min-h-10 rounded-xl px-4 text-sm font-semibold text-slate-700">Keep working</button></div></div>}
          </div>
        </div>
      )}
    </>
  );
}

export default AIChat;
