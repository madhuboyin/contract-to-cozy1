'use client';

import { useRef } from 'react';
import { FolderPlus, Home, ImagePlus, Plus, ScanLine } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

/**
 * Single labeled composer menu replacing the three ambiguous icon-only buttons
 * (temporary chat attachment, permanent Home Record intake, and candidate homes).
 */
export function ComposerToolsMenu({
  disabled = false,
  embedded = false,
  canAttachChatFile = false,
  attachedCount = 0,
  onAttachChatFile,
  onAddHomeRecordFile,
  onScanLabel,
  onOpenCandidates,
}: {
  disabled?: boolean;
  embedded?: boolean;
  canAttachChatFile?: boolean;
  attachedCount?: number;
  onAttachChatFile: (opener: HTMLButtonElement) => void;
  onAddHomeRecordFile: (opener: HTMLButtonElement) => void;
  /** Opens Add a file preset to an appliance label, read on our own server, so a label scan is findable without knowing it lives under Home Records. */
  onScanLabel?: (opener: HTMLButtonElement) => void;
  onOpenCandidates: (opener: HTMLButtonElement) => void;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const opener = () => triggerRef.current as HTMLButtonElement;

  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          disabled={disabled}
          aria-label={attachedCount > 0 ? `Add files or compare homes (${attachedCount} attached)` : 'Add files or compare homes'}
          title={attachedCount > 0 ? `${attachedCount} file${attachedCount === 1 ? '' : 's'} attached to this conversation` : 'Attach a photo or PDF, save a file to Home Records, or compare homes'}
          className={`relative grid h-10 w-10 shrink-0 place-items-center transition disabled:cursor-not-allowed disabled:opacity-40 ${
            embedded
              ? 'rounded-full text-slate-600 hover:bg-slate-100'
              : 'rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
          }`}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          {attachedCount > 0 && (
            <span className="absolute -right-0.5 -top-0.5 grid min-h-4 min-w-4 place-items-center rounded-full bg-emerald-700 px-1 text-[10px] font-bold leading-none text-white" aria-hidden="true">
              {attachedCount > 9 ? '9+' : attachedCount}
            </span>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="top" className="w-72">
        {canAttachChatFile && (
          <DropdownMenuItem onSelect={() => onAttachChatFile(opener())} className="items-start gap-2.5 py-2">
            <ImagePlus className="mt-0.5 h-4 w-4 shrink-0 text-teal-700" aria-hidden="true" />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-slate-900">
                Attach photo, receipt, or PDF{attachedCount > 0 ? ` (${attachedCount})` : ''}
              </span>
              <span className="block text-xs text-slate-500">Ask Cozy about it or extract details</span>
            </span>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => onAddHomeRecordFile(opener())} className="items-start gap-2.5 py-2">
          <FolderPlus className="mt-0.5 h-4 w-4 shrink-0 text-slate-600" aria-hidden="true" />
          <span className="min-w-0">
            <span className="block text-sm font-medium text-slate-900">Save document to Home Records</span>
            <span className="block text-xs text-slate-500">Warranty, insurance policy, receipt, or inspection</span>
          </span>
        </DropdownMenuItem>
        {onScanLabel && (
          <DropdownMenuItem onSelect={() => onScanLabel(opener())} className="items-start gap-2.5 py-2">
            <ScanLine className="mt-0.5 h-4 w-4 shrink-0 text-slate-600" aria-hidden="true" />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-slate-900">Scan an appliance label</span>
              <span className="block text-xs text-slate-500">Auto-fill brand, model, and serial number</span>
            </span>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => onOpenCandidates(opener())} className="items-start gap-2.5 py-2">
          <Home className="mt-0.5 h-4 w-4 shrink-0 text-slate-600" aria-hidden="true" />
          <span className="min-w-0">
            <span className="block text-sm font-medium text-slate-900">Homes I’m considering</span>
            <span className="block text-xs text-slate-500">Compare homes you might buy</span>
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
