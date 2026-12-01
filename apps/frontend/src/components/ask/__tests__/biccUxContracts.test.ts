import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '../../..');
const read = (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8');

describe('BICC UX requirement contracts', () => {
  it('page and panel use the same AskWorkspace semantics', () => {
    const panel = read('components/AIChat.tsx');
    const workspace = read('components/ask/AskWorkspace.tsx');
    expect(panel).toMatch(/<AskWorkspace mode="panel"/);
    expect(workspace).toMatch(/mode\?: 'page' \| 'panel'/);
    for (const semantic of ['ExecutionCard', 'CaptureCards', 'OfflineNotice', 'VoiceInputButton']) expect(workspace).toContain(semantic);
  });

  it('new results, progress, errors, reviews, and the panel dialog expose accessible state and focus contracts', () => {
    const workspace = read('components/ask/AskWorkspace.tsx');
    const capture = read('components/ask/workspace/CaptureCards.tsx');
    const panel = read('components/AIChat.tsx');
    expect(workspace).toMatch(/role="status" aria-live="polite" aria-atomic="true"/);
    expect(workspace).toMatch(/role="alert"/);
    expect(capture).toMatch(/data-ask-review-card/);
    expect(capture).toMatch(/tabIndex=\{-1\}/);
    expect(panel).toMatch(/role="dialog" aria-modal="true"/);
    expect(panel).toMatch(/event\.key === 'Escape'/);
    expect(panel).toContain('FOCUSABLE_SELECTOR');
  });

  it('the single reviewed route parser fails closed and its launch carries canonical ids', () => {
    const route = read('features/ask/routeContext.ts');
    const workspace = read('components/ask/AskWorkspace.tsx');
    expect(route).toMatch(/const RULES: RouteRule\[]/);
    expect(route).toMatch(/return null/);
    expect(workspace).toMatch(/entityType: context\.entityType, entityId: context\.entityId, operationId: context\.operationId/);
  });

  it('offline blocks the common ask path and voice input never owns submission', () => {
    const request = read('components/ask/workspace/useAskRequest.ts');
    const voice = read('components/ask/VoiceInputButton.tsx');
    const offlineGuard = request.indexOf('if (isBrowserOffline())');
    const requestCall = request.indexOf('api.createAskExecution');
    const clearInput = request.indexOf("setInput('')");
    expect(offlineGuard).toBeGreaterThan(0);
    expect(offlineGuard).toBeLessThan(clearInput);
    expect(offlineGuard).toBeLessThan(requestCall);
    expect(voice).not.toMatch(/\.ask\(|onSubmit|createAskExecution/);
    expect(voice).toMatch(/Dismiss voice input error/);
  });
});
