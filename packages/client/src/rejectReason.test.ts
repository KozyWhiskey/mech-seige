import { describe, expect, it } from 'vitest';
import type { CommandRejectReason } from '@mech/sim';

import { rejectReasonText } from './rejectReason';

const ALL: CommandRejectReason[] = [
  'match_ended',
  'not_awaiting_command',
  'turn_index_mismatch',
  'not_active_mech',
  'unknown_mech',
  'mech_destroyed',
  'invalid_hardpoint',
  'hardpoint_offline',
  'unknown_weapon',
  'no_ammo',
  'angle_out_of_range',
  'power_out_of_range',
  'cannot_deploy',
];

describe('rejectReasonText', () => {
  it('maps every CommandRejectReason to player-readable copy', () => {
    for (const reason of ALL) {
      const text = rejectReasonText(reason);
      expect(text.length).toBeGreaterThan(4);
      expect(text).not.toBe(reason);
      expect(text.includes('_')).toBe(false);
    }
  });

  it('names no_ammo specifically', () => {
    expect(rejectReasonText('no_ammo')).toMatch(/ammo/i);
  });
});
