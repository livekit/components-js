import { NextApiRequest, NextApiResponse } from 'next';
import crypto from 'crypto';
import type { TokenSourceRequestPayload, TokenSourceResponsePayload } from 'livekit-client';

const apiKey = process.env.LK_API_KEY;
const apiSecret = process.env.LK_API_SECRET;
const serverUrl = process.env.NEXT_PUBLIC_LK_SERVER_URL || 'ws://localhost:7880';

function base64url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

/**
 * Mint a minimal LiveKit JWT that can only LIST (and read) a scope's threads through the Public API —
 * no room join and no agent dispatch, so (unlike the main token endpoint) it needs no room name.
 *
 * The scope is the participant identity; `agentThread.list`/`read` authorize the Public API list/get
 * calls for it. `sub` carries the identity so `useThreadList` can default its `scope` to it.
 */
function mintThreadListToken(key: string, secret: string, identity: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'HS256', typ: 'JWT' };
  const payload = {
    iss: key,
    sub: identity,
    iat: now,
    nbf: now - 5,
    exp: now + 3600,
    // Public API authorization: list/read this identity's threads. No `video`/`roomConfig` grant — this
    // token is not for joining a room or dispatching an agent.
    agentThread: { scope: identity, list: true, read: true },
  };

  const signingInput = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(payload))}`;
  const signature = crypto.createHmac('sha256', secret).update(signingInput).digest('base64url');
  return `${signingInput}.${signature}`;
}

export default async function handleThreadListToken(req: NextApiRequest, res: NextApiResponse) {
  try {
    if (!apiKey || !apiSecret) {
      throw Error('LK_API_KEY and LK_API_SECRET must be set');
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      res.status(405).json({ error: 'Method Not Allowed. Only POST requests are supported.' });
      return;
    }

    if (!req.body) {
      throw Error('Request body is required');
    }

    const body = req.body as TokenSourceRequestPayload;
    if (!body.participant_identity) {
      throw Error('participant_identity is required');
    }

    const token = mintThreadListToken(apiKey, apiSecret, body.participant_identity);

    const response: TokenSourceResponsePayload = {
      server_url: serverUrl,
      participant_token: token,
    };
    res.status(200).json(response);
  } catch (e) {
    const errorMessage = (e as Error).message;
    console.error('Thread-list token generation error:', errorMessage);
    res.statusMessage = errorMessage;
    res.status(500).json({ error: errorMessage });
  }
}
