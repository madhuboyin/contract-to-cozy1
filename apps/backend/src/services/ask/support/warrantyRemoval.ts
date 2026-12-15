// Declared messages for deleting a warranty and for keeping one warranty of a conflicting group (FRD v1.471). They ride on WARRANTY_UPDATE.
export const WARRANTY_DELETE_MESSAGE = 'Delete this warranty.';
export const WARRANTY_KEEP_MESSAGE = 'Keep this warranty and remove the conflicting ones.';

export const WARRANTY_DELETE_REQUEST = /^\s*(?:please\s+)?(?:delete|remove)\b.{0,100}\bwarrant(?:y|ies)\b/i;
export const WARRANTY_KEEP_REQUEST = /^\s*(?:please\s+)?keep\b.{0,100}\bwarrant(?:y|ies)\b.{0,100}\b(?:archive|delete|remove)\b.{0,60}\b(?:conflict|duplicate|other|one)\b|^\s*(?:please\s+)?keep\b.{0,100}\bwarrant(?:y|ies)\b.{0,100}\bconflict/i;

export const isWarrantyDeleteRequest = (message: string) => message.trim() === WARRANTY_DELETE_MESSAGE || WARRANTY_DELETE_REQUEST.test(message);
export const isWarrantyKeepRequest = (message: string) => message.trim() === WARRANTY_KEEP_MESSAGE || WARRANTY_KEEP_REQUEST.test(message);
