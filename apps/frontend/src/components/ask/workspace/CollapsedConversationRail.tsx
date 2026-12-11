'use client';

import type { ReactNode } from 'react';
import { Compass, History, MessageSquarePlus } from 'lucide-react';

export function CollapsedConversationRail({ onNew, onExpand, onExplore, statusSlot }: { accountLabel?: string; loggingOut?: boolean; onNew: () => void; onExpand: () => void; onExplore?: () => void; onLogout?: () => void; statusSlot?: ReactNode }) {
  return <aside className="hidden w-[4.5rem] shrink-0 flex-col items-center border-r border-stone-200 bg-[#f4f2ed] px-1.5 py-4 lg:flex" aria-label="Ask Cozy conversation navigation">
    <nav className="flex w-full flex-col items-center gap-1.5" aria-label="Conversation actions">
      <button type="button" onClick={onNew} aria-label="New conversation" title="New conversation" className="flex w-full flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-emerald-950 transition hover:bg-white">
        <MessageSquarePlus className="h-5 w-5" aria-hidden="true" />
        <span aria-hidden="true" className="text-[10px] font-medium leading-none text-slate-700">New</span>
      </button>
      {onExplore && <button type="button" onClick={onExplore} aria-label="Explore with Cozy" title="Explore with Cozy" className="flex w-full flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-slate-700 transition hover:bg-white">
        <Compass className="h-5 w-5" aria-hidden="true" />
        <span aria-hidden="true" className="text-[10px] font-medium leading-none text-slate-600">Explore</span>
      </button>}
      <button type="button" id="ask-history-toggle" onClick={onExpand} aria-label="History" title="History" aria-expanded="false" aria-controls="ask-history-rail" className="flex w-full flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-slate-700 transition hover:bg-white">
        <History className="h-5 w-5" aria-hidden="true" />
        <span aria-hidden="true" className="text-[10px] font-medium leading-none text-slate-600">History</span>
      </button>
    </nav>
    {statusSlot && <div className="mt-auto pt-3">{statusSlot}</div>}
  </aside>;
}
