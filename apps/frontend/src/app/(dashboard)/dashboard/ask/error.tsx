'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { getFaro } from '@/lib/monitoring/faro';

export default function AskCozyError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    getFaro()?.api.pushError(error);
  }, [error]);

  return (
    <div className="flex min-h-[70vh] items-center justify-center bg-[#FAF9F6] px-4">
      <div className="w-full max-w-md rounded-2xl border border-stone-200/90 bg-white p-7 text-center shadow-[0_12px_32px_-12px_rgba(15,36,29,0.12)]">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-700">
          <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" strokeWidth={1.75} stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z" />
          </svg>
        </div>
        <h2 className="mt-4 text-xl font-semibold tracking-[-0.02em] text-[#0F241D]">
          Something went wrong in this conversation
        </h2>
        <p className="mt-2 text-sm leading-6 text-stone-600">
          We ran into an unexpected error loading this Ask Cozy view. Your home record is safe—you can retry or start a fresh conversation.
        </p>
        <div className="mt-6 flex flex-col justify-center gap-2.5 sm:flex-row">
          <Link
            href="/dashboard/ask?sessionId=new"
            className="inline-flex min-h-10 items-center justify-center rounded-xl bg-[#0F241D] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#17362C]"
          >
            Start a new conversation
          </Link>
          <button
            type="button"
            onClick={reset}
            className="inline-flex min-h-10 items-center justify-center rounded-xl border border-stone-200 bg-white px-4 py-2 text-sm font-semibold text-stone-700 transition-colors hover:bg-stone-50"
          >
            Try again
          </button>
        </div>
      </div>
    </div>
  );
}
