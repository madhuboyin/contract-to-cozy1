import { ApiError } from '../api/errors';
import type { UploadForm } from '../api/multipart';
import type { Endpoints } from '../api/endpoints';
import { checkStep, checkUpload, resendStep, resendUpload, runIntakeStep, uploadIntake, type StepInput, type UploadInput } from '../intake/intakeFlow';
import { review, reviewAccepted, uploaded } from './fixtures/intake';

const REV = 'b'.repeat(64);
type Deps = Endpoints['intake'] & Pick<Endpoints['ask'], 'operation'>;
const deps = (over: Partial<Record<keyof Deps, unknown>>): Deps => ({
  config: jest.fn(), view: jest.fn(async () => review), revision: jest.fn(async () => REV),
  upload: jest.fn(async () => ({ status: 201, data: uploaded })), step: jest.fn(async () => ({ status: 200, data: reviewAccepted })),
  operation: jest.fn(), ...over,
}) as unknown as Deps;

const file = { uri: 'file:///w.pdf', mimeType: 'application/pdf' as const, name: 'w.pdf', size: 2000, temporary: false };
const upload: UploadInput = { propertyId: 'p1', file, sensitivity: 'STANDARD', operationId: 'op-u' };
const step: StepInput = { propertyId: 'p1', recordId: 'r1', step: { path: 'candidates/c1/review', method: 'POST' }, body: { action: 'CONFIRM' }, operationId: 'op-s', expectedRevision: REV };

const formFields = (form: UploadForm) => Object.fromEntries(form._parts);

test('an upload carries the recovery envelope, the sensitivity and the file', async () => {
  const d = deps({});
  expect(await uploadIntake(d, upload)).toMatchObject({ kind: 'view', view: { state: 'UPLOADED' } });
  const fields = formFields((d.upload as jest.Mock).mock.calls[0][1]);
  expect(JSON.parse(fields.mobileRecovery as string)).toEqual({ version: 1, operationId: 'op-u' });
  expect(fields.sensitivity).toBe('STANDARD');
  expect(fields.file).toMatchObject({ uri: file.uri, name: 'w.pdf', type: 'application/pdf' });
});

test('a lost upload response is looked up and the kept file opened, never uploaded twice', async () => {
  const d = deps({
    upload: jest.fn(async () => { throw new ApiError('Network', 'NETWORK'); }),
    operation: jest.fn(async () => ({ operationId: 'op-u', state: 'ACCEPTED', httpStatus: 201, target: 'intake', resourceId: 'r9', revision: null })),
    view: jest.fn(async () => uploaded),
  });
  expect(await uploadIntake(d, upload)).toMatchObject({ kind: 'view' });
  expect(d.upload).toHaveBeenCalledTimes(1);
  expect(d.view).toHaveBeenCalledWith('p1', 'r9');
});

test('an upload with no record of it is unresolved; an explicit retry reuses the same operation', async () => {
  const d = deps({ operation: jest.fn(async () => { throw new ApiError('nf', 404, 'ASK_MOBILE_NOT_FOUND'); }) });
  expect(await checkUpload(d, upload)).toEqual({ kind: 'unresolved' });
  expect(d.upload).not.toHaveBeenCalled();
  expect(await resendUpload(d, upload)).toMatchObject({ kind: 'view' });
  expect(JSON.parse(formFields((d.upload as jest.Mock).mock.calls[0][1]).mobileRecovery as string).operationId).toBe('op-u');
});

test('a lost upload is never sent again on its own', async () => {
  const d = deps({
    upload: jest.fn(async () => { throw new ApiError('Network', 'NETWORK'); }),
    operation: jest.fn(async () => { throw new ApiError('nf', 404, 'ASK_MOBILE_NOT_FOUND'); }),
  });
  expect(await uploadIntake(d, upload)).toEqual({ kind: 'unresolved' });
  expect(d.upload).toHaveBeenCalledTimes(1);
});

test('the same file again opens the kept record where it was left', async () => {
  const d = deps({
    upload: jest.fn(async () => { throw new ApiError('dup', 409, 'PROPERTY_RECORD_DUPLICATE_CONTENT', { error: { code: 'PROPERTY_RECORD_DUPLICATE_CONTENT', details: { recordId: 'r7' } } }); }),
  });
  expect(await uploadIntake(d, upload)).toMatchObject({ kind: 'view', notice: expect.stringContaining('picked it up where you left off') });
  expect(d.view).toHaveBeenCalledWith('p1', 'r7');
});

test('a refused upload shows our own sentence for its code', async () => {
  const d = deps({ upload: jest.fn(async () => { throw new ApiError('raw', 400, 'ASK_INTAKE_MALWARE_DETECTED'); }) });
  expect(await uploadIntake(d, upload)).toEqual({ kind: 'failed', message: 'This file was blocked because it may be harmful. It was not added.' });
});

test('a step names the reviewed revision and the operation ID', async () => {
  const d = deps({});
  expect(await runIntakeStep(d, step)).toMatchObject({ kind: 'view', view: { candidates: [{ reviewStatus: 'CONFIRMED' }, expect.anything()] } });
  expect(d.step).toHaveBeenCalledWith('p1', 'r1', step.step, { action: 'CONFIRM' }, { version: 1, operationId: 'op-s', expectedRevision: REV });
});

test('a step from a stale screen is refused and the fresh view shown', async () => {
  const d = deps({ step: jest.fn(async () => { throw new ApiError('stale', 409, 'ASK_MOBILE_CONFLICT'); }) });
  expect(await runIntakeStep(d, step)).toMatchObject({ kind: 'changed', view: { state: 'REVIEW' } });
  expect(d.step).toHaveBeenCalledTimes(1);
});

test('a lost step with no record of it is unresolved; only an explicit retry resends it, unchanged', async () => {
  let calls = 0;
  const d = deps({
    step: jest.fn(async () => { calls += 1; if (calls === 1) throw new ApiError('Network', 'NETWORK'); return { status: 200, data: reviewAccepted }; }),
    operation: jest.fn(async () => { throw new ApiError('nf', 404, 'ASK_MOBILE_NOT_FOUND'); }),
  });
  expect(await runIntakeStep(d, step)).toEqual({ kind: 'unresolved' });
  expect(await checkStep(d, step)).toEqual({ kind: 'unresolved' });
  expect(d.step).toHaveBeenCalledTimes(1);
  expect(await resendStep(d, step)).toMatchObject({ kind: 'view' });
  const calls_ = (d.step as jest.Mock).mock.calls;
  expect(calls_).toHaveLength(2);
  expect(calls_[0]).toEqual(calls_[1]);
  expect(d.revision).not.toHaveBeenCalled();
});

test('a duplicate step (202 ACCEPTED) reloads the view instead of acting again', async () => {
  const d = deps({ step: jest.fn(async () => ({ status: 202, data: { operationId: 'op-s', state: 'ACCEPTED', httpStatus: 200, target: 'intake', resourceId: 'r1', revision: null } })) });
  expect(await runIntakeStep(d, step)).toMatchObject({ kind: 'view', view: { state: 'REVIEW' } });
  expect(d.view).toHaveBeenCalledWith('p1', 'r1');
});

test('a refused read keeps the file and explains, with the fresh view', async () => {
  const d = deps({ step: jest.fn(async () => { throw new ApiError('raw upstream', 503, 'AI_CIRCUIT_OPEN'); }), operation: jest.fn(async () => ({ operationId: 'op-s', state: 'REJECTED', httpStatus: 503, target: 'intake', resourceId: null, revision: null })) });
  const outcome = await runIntakeStep(d, { ...step, step: { path: 'analyze', method: 'POST' } });
  expect(outcome).toMatchObject({ kind: 'failed', message: expect.stringContaining('Your file is saved') });
});

test('a 4xx refusal uses the known sentence and never raw server text for 5xx', async () => {
  const d = deps({ step: jest.fn(async () => { throw new ApiError('Accept at least one', 400, 'INSPECTION_NO_ACCEPTED_FINDINGS'); }) });
  expect(await runIntakeStep(d, { ...step, step: { path: 'promote', method: 'POST' } })).toMatchObject({ kind: 'failed', message: 'Accept at least one finding first.' });
});

test('a removed file is reported as gone', async () => {
  const d = deps({ step: jest.fn(async () => { throw new ApiError('nf', 404, 'ASK_MOBILE_NOT_FOUND'); }) });
  expect(await runIntakeStep(d, step)).toEqual({ kind: 'gone' });
});

const readStep: StepInput = { ...step, step: { path: 'analyze', method: 'POST' }, body: { kind: 'AUTO', acknowledgedProcessing: true } };

test('a read the server could not do says so at once, and is over', async () => {
  const d = deps({ step: jest.fn(async () => { throw new ApiError('raw', 503, 'AI_UPSTREAM_ERROR'); }), view: jest.fn(async () => uploaded) });
  expect(await runIntakeStep(d, readStep)).toMatchObject({ kind: 'failed', message: expect.stringContaining('Your file is saved'), view: { state: 'UPLOADED' }, revision: REV });
  expect(d.operation).not.toHaveBeenCalled();
});

test('a read that ended in an unnamed server error is over too, since reading adds nothing', async () => {
  const d = deps({
    step: jest.fn(async () => { throw new ApiError('raw', 502); }), view: jest.fn(async () => uploaded),
    operation: jest.fn(async () => ({ operationId: 'op-s', state: 'UNKNOWN', httpStatus: 502, target: 'intake', resourceId: 'r1', revision: null })),
  });
  expect(await runIntakeStep(d, readStep)).toMatchObject({ kind: 'failed', message: expect.stringContaining('try again') });
});

test('a step that may have added something stays unresolved after a server error', async () => {
  const d = deps({
    step: jest.fn(async () => { throw new ApiError('raw', 503, 'AI_UPSTREAM_ERROR'); }),
    operation: jest.fn(async () => ({ operationId: 'op-s', state: 'UNKNOWN', httpStatus: 503, target: 'intake', resourceId: 'r1', revision: null })),
  });
  expect(await runIntakeStep(d, { ...step, step: { path: 'promote', method: 'POST' } })).toEqual({ kind: 'unresolved' });
});

test('an upload that could not be stored says nothing was saved; one that ended unknown can be added again', async () => {
  const stored = deps({ upload: jest.fn(async () => { throw new ApiError('raw', 503, 'PROPERTY_RECORD_STORAGE_UNAVAILABLE'); }) });
  expect(await uploadIntake(stored, upload)).toMatchObject({ kind: 'failed', message: expect.stringContaining('nothing was saved') });
  const unknown = (resourceId: string | null) => deps({ operation: jest.fn(async () => ({ operationId: 'op-u', state: 'UNKNOWN', httpStatus: 500, target: 'intake', resourceId, revision: null })), view: jest.fn(async () => uploaded) });
  expect(await checkUpload(unknown(null), upload)).toMatchObject({ kind: 'failed', message: expect.stringContaining('Add it again') });
  expect(await checkUpload(unknown('r9'), upload)).toMatchObject({ kind: 'view' });
});
