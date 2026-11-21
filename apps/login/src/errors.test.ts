import { describe, expect, it } from 'vitest';
import { ApiError, NETWORK_ERROR } from './api.js';
import {
  oidcProblem,
  outcome,
  passkeyFailure,
  retryIn,
  safeHomeUrl,
  safeRequestId,
} from './errors.js';

const REF = '4f6c2c7e-1a2b-4c3d-8e9f-0a1b2c3d4e5f';
const webAuthnError = (name: string, code?: string) =>
  Object.assign(new Error('browser detail'), { name, code });

describe('API errors', () => {
  it('ends the flow on an expired interaction, with the reference', () => {
    const o = outcome(new ApiError('interaction_expired', 'This sign-in session expired.', REF));
    expect(o).toMatchObject({ show: 'page', problem: { kind: 'expired', requestId: REF } });
  });

  it('shows a blocked account as a page', () => {
    expect(outcome(new ApiError('account_disabled', 'x'))).toMatchObject({
      show: 'page',
      problem: { kind: 'denied' },
    });
  });

  it('says when to retry after a rate limit', () => {
    const o = outcome(new ApiError('rate_limited', 'Too many attempts.', REF, 90));
    expect(o).toEqual({
      show: 'inline',
      message: 'Too many attempts. Please try again in 2 minutes.',
      requestId: undefined,
    });
  });

  it('gives server errors generic copy and the reference', () => {
    expect(outcome(new ApiError('internal_error', 'stack trace?', REF))).toEqual({
      show: 'inline',
      message: 'Something went wrong on our side. Please try again.',
      requestId: REF,
    });
  });

  it('explains a network failure', () => {
    expect(outcome(new ApiError(NETWORK_ERROR, 'x'))).toMatchObject({
      show: 'inline',
      message: expect.stringContaining('connection'),
    });
  });

  it('keeps specific server messages on the form', () => {
    expect(outcome(new ApiError('otp_invalid', 'That code is incorrect or has expired.'))).toEqual({
      show: 'inline',
      message: 'That code is incorrect or has expired.',
      requestId: undefined,
    });
  });

  it('never shows a malformed request id', () => {
    expect(safeRequestId('<a href=x>')).toBeUndefined();
    expect(safeRequestId(REF)).toBe(REF);
  });
});

describe('the /error page', () => {
  it.each([
    ['invalid_redirect_uri', 'misconfigured'],
    ['invalid_client', 'misconfigured'],
    ['interaction_expired', 'expired'],
    ['access_denied', 'denied'],
    ['server_error', 'server'],
    ['made_up', 'server'],
    [null, 'server'],
    ['__proto__', 'server'],
  ])('shows %s as %s', (code, kind) => {
    expect(oidcProblem(code, REF)).toMatchObject({ kind, requestId: REF });
  });

  it('drops a crafted reference', () => {
    expect(oidcProblem('invalid_client', 'javascript:alert(1)').requestId).toBeUndefined();
  });
});

describe('WebAuthn errors', () => {
  it.each([
    [webAuthnError('NotAllowedError', 'ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY'), 'cancelled'],
    [new DOMException('closed', 'NotAllowedError'), 'cancelled'],
    [webAuthnError('AbortError', 'ERROR_CEREMONY_ABORTED'), 'aborted'],
    [new DOMException('aborted', 'AbortError'), 'aborted'],
    [new DOMException('no algorithm', 'NotSupportedError'), 'unsupported'],
    [
      webAuthnError('ConstraintError', 'ERROR_AUTHENTICATOR_MISSING_USER_VERIFICATION_SUPPORT'),
      'unsupported',
    ],
    [new Error('WebAuthn is not supported in this browser'), 'unsupported'],
    [
      webAuthnError('InvalidStateError', 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED'),
      'already_registered',
    ],
    [webAuthnError('SecurityError', 'ERROR_INVALID_RP_ID'), 'security'],
    [webAuthnError('UnknownError', 'ERROR_AUTHENTICATOR_GENERAL_ERROR'), 'failed'],
    [new TypeError('x is undefined'), undefined],
  ])('classifies %s', (err, expected) => {
    expect(passkeyFailure(err)).toBe(expected);
  });

  it('ignores a request aborted for another one', () => {
    expect(outcome(webAuthnError('AbortError', 'ERROR_CEREMONY_ABORTED'))).toEqual({
      show: 'nothing',
    });
  });

  it('sends unsupported devices to passkey help', () => {
    expect(outcome(new DOMException('x', 'NotSupportedError'))).toEqual({ show: 'help' });
  });

  it('never shows the browser’s own message', () => {
    const o = outcome(webAuthnError('NotAllowedError'));
    expect(o).toMatchObject({ show: 'inline' });
    expect(JSON.stringify(o)).not.toContain('browser detail');
  });
});

describe('helpers', () => {
  it.each([
    [1, 'in 1 second'],
    [45, 'in 45 seconds'],
    [60, 'in 1 minute'],
    [61, 'in 2 minutes'],
    [86_400, 'in 24 hours'],
  ])('retryIn(%i) is "%s"', (s, text) => {
    expect(retryIn(s)).toBe(text);
  });

  it('links back only to an http(s) origin', () => {
    expect(safeHomeUrl('https://rp.example')).toBe('https://rp.example');
    expect(safeHomeUrl('http://localhost:4000')).toBe('http://localhost:4000');
    expect(safeHomeUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeHomeUrl('https://rp.example/path?x=1')).toBeUndefined();
    expect(safeHomeUrl(undefined)).toBeUndefined();
  });
});
