import { ParticipantKind, RemoteParticipant, Room } from 'livekit-client';
import { describe, expect, it } from 'vitest';
import type { ParticipantIdentifier } from '../types';
import { participantByIdentifierObserver } from './participant';

const { STANDARD, SIP, AGENT } = ParticipantKind;

describe('participantByIdentifierObserver', () => {
  /** Connects one participant per kind, named after it, and returns the one that is matched. */
  function match(identifier: ParticipantIdentifier, kinds: ParticipantKind[]) {
    const room = new Room();
    kinds.forEach((kind) => {
      const identity = ParticipantKind[kind];
      room.remoteParticipants.set(
        identity,
        new RemoteParticipant(
          room.engine.client,
          `PA_${identity}`,
          identity,
          undefined,
          undefined,
          undefined,
          undefined,
          kind,
        ),
      );
    });

    let matched: RemoteParticipant | undefined;
    participantByIdentifierObserver(room, identifier)
      .subscribe((participant) => (matched = participant))
      .unsubscribe();
    return matched?.identity;
  }

  it.each([
    ['STANDARD', STANDARD],
    ['SIP', SIP],
    ['AGENT', AGENT],
  ])('finds the %s participant by its kind', (identity, kind) => {
    expect(match({ kind }, [AGENT, SIP, STANDARD])).toBe(identity);
    expect(match({ kind }, [STANDARD, SIP, AGENT])).toBe(identity);
  });

  it('finds nobody when only other kinds are connected', () => {
    expect(match({ kind: STANDARD }, [AGENT, SIP])).toBeUndefined();
    expect(match({ kind: AGENT }, [STANDARD, SIP])).toBeUndefined();
  });

  it('requires both the kind and the identity to match', () => {
    expect(match({ kind: STANDARD, identity: 'AGENT' }, [AGENT, STANDARD])).toBeUndefined();
    expect(match({ kind: AGENT, identity: 'AGENT' }, [STANDARD, AGENT])).toBe('AGENT');
  });

  it('accepts any kind when only an identity is given', () => {
    expect(match({ identity: 'AGENT' }, [STANDARD, AGENT])).toBe('AGENT');
  });
});
