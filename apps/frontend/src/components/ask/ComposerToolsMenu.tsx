'use client';

import { useRef } from 'react';
import { FolderPlus, Home, ImagePlus, Plus } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';

/**
 * Single labeled composer menu replacing the three ambiguous icon-only buttons
 * (temporary chat attachment, permanent Home Record intake, and candidate homes).
 */
export function ComposerToolsMenu({
  disabled = false,
  embedded = false,
  canAttachChatFile = false,
  onAttachChatFile,
  onAddHomeRecordFile,
  onOpenCandidates,
}: {
  disabled?: boolean;
  embedded?: boolean;
  canAttachChatFile?: boolean;
  onAttachChatFile: (opener: HTMLButtonElement) => void;
  onAddHomeRecordFile: (opener: HTMLButtonElement) => void;
  onOpenCandidates: (opener: HTMLButtonElement) => void;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const opener = () => triggerRef.current as HTMLButtonElement;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          disabled={disabled}
          aria-label="Add files or compare homes"
          title="Attach a photo or PDF, save a file to Home Records, or compare homes"
          className={`grid h-10 w-10 shrink-0 place-items-center transition disabled:cursor-not-allowed disabled:opacity-40 ${
            embedded
              ? 'rounded-full text-slate-600 hover:bg-slate-100'
              : 'rounded-full border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
          }`}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="top" className="w-72">
        {canAttachChatFile && (
          <DropdownMenuItem onSelect={() => onAttachChatFile(opener())} className="items-start gap-2.5 py-2">
            <ImagePlus className="mt-0.5 h-4 w-4 shrink-0 text-slate-600" aria-hidden="true" />
            <span className="min-w-0">
              <span className="block text-sm font-medium text-slate-900">Ask about a photo or PDF</span>
              <span className="block text-xs text-slate-500">Temporary · removed within 24 hours</span>
            </span>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onSelect={() => onAddHomeRecordFile(opener())} className="items-start gap-2.5 py-2">
          <FolderPlus className="mt-0.5 h-4 w-4 shrink-0 text-slate-600" aria-hidden="true" />
          <span className="min-w-0">
            <span className="block text-sm font-medium text-slate-900">Save a file to Home Records</span>
            <span className="block text-xs text-slate-500">Permanent · warranty, receipt, or inspection</span>
          </span>
        </DropdownMenuItem>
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
