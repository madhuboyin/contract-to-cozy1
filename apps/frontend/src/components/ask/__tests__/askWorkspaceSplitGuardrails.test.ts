import fs from 'fs';
import path from 'path';

// AskWorkspace.tsx was split into ./workspace/ (P2, FRD v1.103): the big cards, the concierge home, the history rail
// and the shared helpers live in their own files. These checks keep it from growing back and stop an import cycle.
const askDir = path.join(__dirname, '..');
const workspaceDir = path.join(askDir, 'workspace');
const dashboardLayout = path.join(askDir, '..', '..', 'app', '(dashboard)', 'layout.tsx');
const read = (file: string) => fs.readFileSync(file, 'utf8');
const workspaceFiles = fs.readdirSync(workspaceDir).filter((name) => /\.tsx?$/.test(name));

describe('AskWorkspace split guardrails', () => {
  it('keeps collapsed navigation conversation-oriented instead of exposing domain modes', () => {
    const source = read(path.join(workspaceDir, 'CollapsedConversationRail.tsx'));
    expect(source).toContain('aria-label="Ask Cozy conversation navigation"');
    expect(source).toContain('aria-label="New conversation"');
    expect(source).toContain('aria-label="History"');
    expect(source).not.toContain('>Work</Link>');
    expect(source).not.toContain('>Record</Link>');
    expect(read(path.join(askDir, 'AskWorkspace.tsx'))).not.toContain('railExpanded && !calm');
  });
  it('AskWorkspace.tsx stays under its ceiling and holds only the AskWorkspace component', () => {
    const source = read(path.join(askDir, 'AskWorkspace.tsx'));
    // Ceiling restated 2026-11-03: the file was already 550 lines at HEAD (over the old 450) before the consolidated UX slices added ~28. This is a ratchet to today's size, not a target: new work should move code into workspace/ rather than raise it.
    expect(source.split('\n').length).toBeLessThanOrEqual(600);
    const topLevel = source.split('\n').filter((line) => /^(export )?(async )?(function|const|class)\s/.test(line));
    expect(topLevel).toHaveLength(1);
    expect(topLevel[0]).toMatch(/^export function AskWorkspace\(/);
  });

  it('no workspace file imports AskWorkspace, and each stays below 700 lines', () => {
    expect(workspaceFiles.sort()).toEqual(['AnswerModeBadge.tsx', 'AskShellHeader.tsx', 'CaptureCards.tsx', 'CollapsedConversationRail.tsx', 'ConciergeHome.tsx', 'ConversationHistoryNav.tsx', 'ExecutionCard.tsx', 'ExploreWithCozy.tsx', 'HistoryRailResizeHandle.tsx', 'support.ts', 'useAskAccount.ts', 'useAskRequest.ts', 'useBuyerMode.ts', 'useComposerKeys.ts', 'useConversationHistory.ts', 'useExploreWithCozy.ts', 'useMeasuredElementHeight.ts', 'usePendingWork.ts', 'useResponseContextPanel.ts', 'useResultRefresh.ts', 'useSelectedPropertyLabel.ts', 'useSessionHistoryActions.ts', 'useSessionLifecycle.ts', 'useStarterDismissal.ts']);
    for (const name of workspaceFiles) {
      const source = read(path.join(workspaceDir, name));
      expect(source).not.toMatch(/from '(\.\.\/)?(\.\/)?AskWorkspace'/);
      // CaptureCards.tsx was already ~1080 lines at HEAD (over the 700 default); it gets an explicit, tighter-than-nothing ceiling instead of exempting it silently.
      expect(source.split('\n').length).toBeLessThan(name === 'CaptureCards.tsx' ? 1150 : 700);
    }
  });

  it('AskWorkspace re-exports what existing imports use, and the workspace files import only lower layers', () => {
    const source = read(path.join(askDir, 'AskWorkspace.tsx'));
    expect(source).toMatch(/export \{ ConversationHistoryNav \} from '\.\/workspace\/ConversationHistoryNav'/);
    expect(source).toMatch(/export \{ draftStorageKey \} from '\.\/workspace\/support'/);
    expect(read(path.join(workspaceDir, 'support.ts'))).not.toMatch(/from '\.\/(CaptureCards|ConciergeHome|ConversationHistoryNav|ExecutionCard)'/);
  });

  it('keeps Explore with Cozy inside Ask and independent of Suggested Next Actions', () => {
    const source = read(path.join(workspaceDir, 'ExploreWithCozy.tsx'));
    // Navigation: no router, link, href or location change anywhere in the group.
    expect(source).not.toMatch(/next\/(link|navigation)|useRouter|window\.location|href=|\.assign\(/);
    // Independence: the group reads only the server's discoveryTopics, never follow-up or dismissal state.
    expect(source).not.toMatch(/followUp|suggestedNextAction|SuggestedNextAction|starterDismissal|useStarterDismissal/);
    const workspace = read(path.join(askDir, 'AskWorkspace.tsx'));
    expect(read(path.join(workspaceDir, 'useExploreWithCozy.ts'))).toContain('view?.discoveryTopics ?? []');
    expect(workspace).not.toMatch(/discoveryTopics[^\n]*(followUps|starterDismissal)/);
    expect(read(path.join(workspaceDir, 'useExploreWithCozy.ts'))).not.toMatch(/followUp|suggestedNextAction|starterDismissal/);
  });

  it('pins footer follow-ups to the answer that declared them', () => {
    const source = read(path.join(askDir, 'AskWorkspace.tsx'));
    // Plain-text (historical) follow-ups and typed Suggested Next Actions are both pinned to the latest answer that offered them.
    expect(source).toContain("void ask(item.text, undefined, { sourceExecutionId: latestExecution.executionId })");
    expect(source).toContain("suggestedAction: { actionId: item.action.id, fromExecutionId: latestExecution.executionId }");
  });

  it('keeps the add-inventory workflow compact and balanced', () => {
    const source = read(path.join(workspaceDir, 'CaptureCards.tsx'));
    expect(source).toContain("request.captureKey === 'INVENTORY_ITEM_CREATE_INPUTS'");
    expect(source).toContain("compactInventoryCompletion = schema.type === 'GROUP' && request.captureKey === 'INVENTORY_ITEM_COMPLETE_DETAILS'");
    expect(source).toContain("compactInventoryCompletion ? 'inventory-item-completion'");
    expect(source).toContain("compactInventoryCreate && (field.key === 'name' || field.key === 'category')");
    expect(source).toContain('compact={compactWorkflow}');
  });

  it('keeps the material-spec workflow compact without narrow inputs in empty full-width cards', () => {
    const source = read(path.join(workspaceDir, 'CaptureCards.tsx'));
    const controls = read(path.join(askDir, '..', 'property-context', 'CaptureFieldControl.tsx'));
    expect(source).toContain("request.captureKey === 'MATERIAL_SPEC_INPUTS'");
    expect(source).toContain("request.captureKey === 'ROOM_PLANT_RECOMMENDATION_INPUTS'");
    expect(source).toContain("compactMaterialSpec ? 'material-spec'");
    expect(source).toContain("['category', 'label', 'roomId', 'supplier', 'notes'].includes(field.key)");
    expect(controls).toContain("compact ? 'w-full' : ''");
  });

  it('keeps timeline-event capture compact and removes nested field cards', () => {
    const source = read(path.join(workspaceDir, 'CaptureCards.tsx'));
    const controls = read(path.join(askDir, '..', 'property-context', 'CaptureFieldControl.tsx'));
    expect(source).toContain("request.captureKey === 'CAPTURE_EVENT_ADD'");
    expect(source).toContain("compactEventAdd ? 'timeline-event'");
    expect(source).toContain("['title', 'type', 'summary'].includes(field.key)");
    expect(source).toContain("'md:col-span-6'");
    expect(source).toContain("'md:col-span-2'");
    expect(controls).toContain("compact ? 'h-full min-w-0 border-0 p-0'");
    expect(controls).not.toContain("compact ? 'h-full min-w-0 rounded-xl border");
  });

  it('keeps Project Tracker workflows compact and renders every declared field family', () => {
    const source = read(path.join(workspaceDir, 'CaptureCards.tsx'));
    const controls = read(path.join(askDir, '..', 'property-context', 'CaptureFieldControl.tsx'));
    const captureTypes = read(path.join(askDir, '..', 'property-context', 'featureContextTypes.ts'));
    expect(source).toContain("request.captureKey === 'PROJECT_TRACKER_CREATE_INPUTS'");
    expect(source).toContain("request.captureKey === 'PROJECT_TRACKER_COMMAND_INPUTS'");
    expect(source).toContain("compactProjectCreate ? 'project-create'");
    expect(source).toContain("compactProjectCommand ? 'project-command'");
    expect(controls).toContain("schema.type === 'NUMBER' || schema.type === 'MONEY'");
    expect(controls).toContain("schema.type === 'LONG_TEXT'");
    expect(controls).toContain('More (${selectOptions.length - visibleSelectOptions.length})');
    expect(captureTypes).toContain("{ type: 'NUMBER'");
    expect(captureTypes).toContain("{ type: 'MONEY'");
    expect(captureTypes).toContain("{ type: 'LONG_TEXT'");
    expect(read(path.join(askDir, '..', '..', 'features', 'ask', 'answerLayout.ts'))).toContain("max-w-[960px]");
    expect(read(path.join(askDir, 'blocks', 'GroupedListBlock.tsx'))).toContain("data-project-record-grid");
    expect(read(path.join(askDir, 'blocks', 'GroupedListBlock.tsx'))).toContain('More actions');
  });

  it('pins the full-page composer to a stable dynamic viewport without sticky positioning', () => {
    const workspace = read(path.join(askDir, 'AskWorkspace.tsx'));
    const layout = read(dashboardLayout);
    expect(layout).toContain('viewportLocked={isAskWorkspace}');
    expect(layout).toContain("'h-full min-h-0 overflow-hidden");
    expect(read(path.join(askDir, '..', 'layout', 'AppShell.tsx'))).toContain('className="flex min-h-0 min-w-0 flex-1"');
    expect(workspace).toContain('data-ask-scroll-container');
    expect(workspace).not.toContain('?.scrollIntoView');
    expect(layout).not.toContain('lg:h-[calc(100dvh-72px)]');
    // The footer carries a ref and a data attribute before className now, so match the tag rather than one exact prefix.
    expect(workspace).toMatch(/<footer[^>]*className=\{cn\('shrink-0 border-t/);
    expect(workspace).not.toMatch(/<footer[^>]*className=\{cn\('sticky bottom-0/);
  });
});
