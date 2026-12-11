'use client';

import { Compass, History, MessageSquarePlus } from 'lucide-react';

export function CollapsedConversationRail({ onNew, onExpand, onExplore }: { accountLabel?: string; loggingOut?: boolean; onNew: () => void; onExpand: () => void; onExplore?: () => void; onLogout?: () => void }) {
  return <aside className="hidden w-[4.5rem] shrink-0 flex-col items-center border-r border-stone-200 bg-[#f4f2ed] px-2 py-4 lg:flex" aria-label="Ask Cozy conversation navigation">
    <nav className="flex w-full flex-col items-center gap-2" aria-label="Conversation actions">
      <button type="button" onClick={onNew} aria-label="New conversation" title="New conversation" className="grid h-11 w-11 place-items-center rounded-xl text-emerald-950 transition hover:bg-white"><MessageSquarePlus className="h-5 w-5" aria-hidden="true" /></button>
      {onExplore && <button type="button" onClick={onExplore} aria-label="Explore with Cozy" title="Explore with Cozy" className="grid h-11 w-11 place-items-center rounded-xl text-slate-700 transition hover:bg-white"><Compass className="h-5 w-5" aria-hidden="true" /></button>}
      <button type="button" id="ask-history-toggle" onClick={onExpand} aria-label="History" title="History" aria-expanded="false" aria-controls="ask-history-rail" className="grid h-11 w-11 place-items-center rounded-xl text-slate-700 transition hover:bg-white"><History className="h-5 w-5" aria-hidden="true" /></button>
    </nav>
  </aside>;
}
