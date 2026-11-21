import { z } from 'zod';

/** Shape check only; the WebAuthn library performs full verification. */
const credentialSchema = z
  .object({
    id: z.string().min(1).max(1024),
    rawId: z.string().min(1).max(1024),
    type: z.literal('public-key'),
    response: z.object({}).passthrough(),
    clientExtensionResults: z.object({}).passthrough(),
  })
  .passthrough();

export const credentialBody = z.object({ credential: credentialSchema });

/** Passkey sign-in: the explicit prompt (default) or the autofill request (conditional mediation). */
const mediation = z.literal('conditional').optional();
export const loginOptionsBody = z.object({ mediation });
export const loginVerifyBody = credentialBody.extend({ mediation });
