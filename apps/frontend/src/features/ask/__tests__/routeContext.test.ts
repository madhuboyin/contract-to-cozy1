import { resolveRouteAskContext } from '../routeContext';

describe('resolveRouteAskContext', () => {
  it('parses the home and the exact item from a reviewed inventory route and its sub-pages', () => {
    const expected = { propertyId: 'prop_12345', entityType: 'INVENTORY_ITEM', entityId: 'item-98765', operationId: 'REPLACEMENT_GUIDANCE' };
    expect(resolveRouteAskContext('/dashboard/properties/prop_12345/inventory/items/item-98765')).toMatchObject(expected);
    expect(resolveRouteAskContext('/dashboard/properties/prop_12345/inventory/items/item-98765/replace-repair')).toMatchObject(expected);
    expect(resolveRouteAskContext('/dashboard/properties/prop_12345/inventory/items/item-98765/coverage?x=1#y')).toMatchObject(expected);
  });
  it('stays generic for unsupported routes and malformed identifiers', () => {
    expect(resolveRouteAskContext('/dashboard/properties/prop_12345/inventory')).toBeNull();
    expect(resolveRouteAskContext('/dashboard/properties/prop_12345/inventory/items/item-98765/other')).toBeNull();
    expect(resolveRouteAskContext('/dashboard/properties/p/inventory/items/i')).toBeNull();
    expect(resolveRouteAskContext('/dashboard/properties/prop_12345/inventory/items/../../x')).toBeNull();
    expect(resolveRouteAskContext('/dashboard/ask')).toBeNull();
    expect(resolveRouteAskContext(null)).toBeNull();
  });
  it('takes both ids from the route itself, so a different item yields a different context and never carries the old one', () => {
    const a = resolveRouteAskContext('/dashboard/properties/prop_12345/inventory/items/item-aaaaaa');
    const b = resolveRouteAskContext('/dashboard/properties/prop_67890/inventory/items/item-bbbbbb');
    expect(a?.entityId).toBe('item-aaaaaa');
    expect(b).toMatchObject({ propertyId: 'prop_67890', entityId: 'item-bbbbbb' });
  });
  it('parses the home and project id from a reviewed project detail route and ignores /projects/new', () => {
    expect(resolveRouteAskContext('/dashboard/properties/prop_12345/projects/proj-98765')).toMatchObject({
      propertyId: 'prop_12345', entityType: 'PROJECT_RECORD', entityId: 'proj-98765', operationId: 'PROJECT_TRACKER_PROJECTS', label: 'this project',
    });
    expect(resolveRouteAskContext('/dashboard/properties/prop_12345/projects/new')).toBeNull();
  });
  it('parses reviewed claim, warranty, maintenance, and document detail routes and ignores /new', () => {
    expect(resolveRouteAskContext('/dashboard/properties/prop_12345/claims/claim-98765')).toMatchObject({
      propertyId: 'prop_12345', entityType: 'CLAIM', entityId: 'claim-98765', operationId: 'INCIDENT_CLAIM_STATUS', label: 'this claim',
    });
    expect(resolveRouteAskContext('/dashboard/properties/prop_12345/warranties/warr-98765')).toMatchObject({
      propertyId: 'prop_12345', entityType: 'WARRANTY', entityId: 'warr-98765', operationId: 'WARRANTY_LOOKUP', label: 'this warranty',
    });
    expect(resolveRouteAskContext('/dashboard/properties/prop_12345/maintenance/task-98765')).toMatchObject({
      propertyId: 'prop_12345', entityType: 'MAINTENANCE_TASK', entityId: 'task-98765', operationId: 'MAINTENANCE_STATUS', label: 'this maintenance task',
    });
    expect(resolveRouteAskContext('/dashboard/properties/prop_12345/documents/doc-98765')).toMatchObject({
      propertyId: 'prop_12345', entityType: 'DOCUMENT', entityId: 'doc-98765', operationId: 'DOCUMENT_LOOKUP', label: 'this document',
    });
    for (const seg of ['claims', 'warranties', 'maintenance', 'documents']) {
      expect(resolveRouteAskContext(`/dashboard/properties/prop_12345/${seg}/new`)).toBeNull();
    }
  });
});
