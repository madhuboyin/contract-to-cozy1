// Leaf module (no handler imports) so every handler can offer inventory next steps that stay inside Ask instead of
// linking out to the desktop inventory page.

// Must equal INVENTORY_ADD_MESSAGE in askFocusedGuidance.ts (pinned by test): the create handler recognises the
// declared launch by this message plus operationId INVENTORY_ITEM_CREATE.
export const INVENTORY_ADD_MESSAGE = 'Add an item to my home inventory.';

/** Beside what one room holds: the form opens with that room chosen (the same grammar as "Add another item to the ..."). */
export const inventoryAddItemHereAction = (roomName: string) => ({ ...inventoryAddItemAction(), message: `Add an item to the ${roomName}` });

export const inventoryAddItemAction = () => ({ id: 'add-inventory-item', label: 'Add an item', interactionType: 'START_WORKFLOW' as const, message: INVENTORY_ADD_MESSAGE, operationId: 'INVENTORY_ITEM_CREATE', style: 'PRIMARY' as const });

// Opens one item's record inline. The lookup resolves the item by exact name, the same way the other item actions do.
export const inventoryViewItemAction = (name: string, style: 'PRIMARY' | 'SECONDARY' = 'PRIMARY') => ({
  id: 'view-inventory-item', label: 'View this item', interactionType: 'START_WORKFLOW' as const,
  message: `Show inventory item "${name}"`, operationId: 'INVENTORY_LOOKUP', style,
});

export const inventoryShowAllAction = (style: 'PRIMARY' | 'SECONDARY' = 'PRIMARY') => ({
  id: 'show-inventory', label: 'Show my home inventory', interactionType: 'START_WORKFLOW' as const,
  message: 'Show my home inventory', operationId: 'INVENTORY_LOOKUP', style,
});

// After an item is added: another one in the same room, in one tap. The message is the plain create grammar ("Add an item to the Kitchen"), which
// the create handler resolves to the room by exact name, so the form opens with the room already chosen.
export const inventoryAddAnotherToRoomAction = (roomName: string) => ({
  id: 'add-inventory-item-to-room', label: `Add another item to the ${roomName}`.slice(0, 80), interactionType: 'START_WORKFLOW' as const,
  message: `Add an item to the ${roomName}`, operationId: 'INVENTORY_ITEM_CREATE', style: 'SECONDARY' as const,
});

// A room row's own "add an item here" action (review 2026-12-16). Declared explicitly on each room a contributor or owner can add to, never
// inferred from the room's rename actions: adding inventory and correcting a room are separate. The row's entity (INVENTORY_ROOM + its id)
// travels with the press, so the create handler opens the form with that room already chosen. Row actions cannot be START_WORKFLOW.
export const inventoryAddItemToRoomRowAction = (empty: boolean) => ({
  id: 'add-inventory-item', label: empty ? 'Add first item' : 'Add an item', interactionType: 'CONVERSATION_CONTINUE' as const,
  message: INVENTORY_ADD_MESSAGE, operationId: 'INVENTORY_ITEM_CREATE', style: 'PRIMARY' as const,
});

// What a viewer sees in place of the add action: who can add, so the missing button is explained rather than silently absent.
export const INVENTORY_ADD_ROLE_NOTE = 'Only an owner or contributor can add items.';
