'use client';

import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import BuyerPlanPage from '@/app/(dashboard)/dashboard/properties/[id]/buyer-plan/page';
import { BuyerWorkspaceContext } from '@/app/(dashboard)/dashboard/properties/[id]/buyer-plan/BuyerWorkspaceContext';
import type { BuyerPlanWorkspaceKey } from '@/app/(dashboard)/dashboard/properties/[id]/buyer-plan/BuyerPlanExperience';

export default function BuyerToolsDialog({ propertyId, workspace, close }: {
  propertyId: string; workspace: BuyerPlanWorkspaceKey | null; close(): void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return createPortal(
    <dialog ref={dialog} aria-label="Purchase tools" onCancel={close}
      onSubmit={event => event.stopPropagation()}
      className="m-auto max-h-[90dvh] w-[96vw] max-w-6xl overflow-y-auto rounded-2xl bg-white shadow-xl backdrop:bg-slate-950/40">
      <div className="sticky top-0 z-20 flex justify-between border-b bg-white p-3">
        <strong>Purchase tools</strong>
        <button type="button" className="rounded-lg px-3 py-2 font-semibold text-teal-800 hover:bg-teal-50" onClick={close}>Return to Ask</button>
      </div>
      <BuyerWorkspaceContext.Provider value={{ propertyId, workspace }}>
        <BuyerPlanPage />
      </BuyerWorkspaceContext.Provider>
    </dialog>, document.body);
}
