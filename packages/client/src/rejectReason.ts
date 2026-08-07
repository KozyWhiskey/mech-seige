import type { CommandRejectReason } from '@mech/sim';

/**
 * Player-facing copy for every `CommandRejectReason`, plus the transport-level
 * codes the net path can surface before the sim sees the command.
 */
const REASON_TEXT: Record<CommandRejectReason, string> = {
  match_ended: 'The match is over.',
  not_awaiting_command: 'Not your turn to act.',
  turn_index_mismatch: 'Stale command — turn already moved on.',
  not_active_mech: 'That mech is not up.',
  unknown_mech: 'Unknown mech.',
  mech_destroyed: 'That mech is destroyed.',
  invalid_hardpoint: 'No weapon in that hardpoint.',
  hardpoint_offline: 'Hardpoint offline — arms destroyed.',
  unknown_weapon: 'Unknown weapon.',
  no_ammo: 'Out of ammo — switch hardpoint or pass.',
  angle_out_of_range: 'Aim angle out of range.',
  power_out_of_range: 'Power out of range.',
  cannot_deploy: 'This chassis cannot deploy.',
};

const TRANSPORT_TEXT: Record<string, string> = {
  not_your_mech: 'That is not your mech.',
  not_your_turn: 'It is not your turn.',
  stale_turn_index: 'Stale command — turn already moved on.',
  bad_command: 'Malformed command.',
  match_ended: 'The match is over.',
};

/** Map a reject reason / error code to a short toast line. */
export function rejectReasonText(reason: string): string {
  if (reason in REASON_TEXT) return REASON_TEXT[reason as CommandRejectReason];
  if (reason in TRANSPORT_TEXT) return TRANSPORT_TEXT[reason];
  // Local transport's pre-sim gate used free-form strings historically.
  if (reason === 'match has ended') return REASON_TEXT.match_ended;
  if (reason === 'stale or reordered turnIndex') return REASON_TEXT.turn_index_mismatch;
  if (reason === "not this mech’s turn" || reason === "not this mech's turn") {
    return REASON_TEXT.not_active_mech;
  }
  if (reason === 'unknown mech') return REASON_TEXT.unknown_mech;
  if (reason === 'mech is destroyed') return REASON_TEXT.mech_destroyed;
  return reason.startsWith('sim rejected') ? reason : `Command refused: ${reason}`;
}
