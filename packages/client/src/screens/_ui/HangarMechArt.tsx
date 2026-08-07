/**
 * Hangar / menu mech art — prefers authored PNGs per chassis class.
 * Match bake stays separate (tiny modular sprites); this path is for
 * large readable bay previews that must read like the concept refs.
 */
import type { ChassisDef } from '@mech/sim';
import { MechSilhouette } from './mech';

const HANGAR_ART: Record<string, string> = {
  scout: '/art/hangar/scout.png',
  skirmisher: '/art/hangar/skirmisher.png',
  bulwark: '/art/hangar/bulwark.png',
  siege: '/art/hangar/siege.png',
};

export function hangarArtUrl(chassisId: string | undefined | null): string | null {
  if (!chassisId) return null;
  return HANGAR_ART[chassisId] ?? null;
}

export function HangarMechArt({
  chassis,
  size = 320,
  heat = 40,
  className = '',
  weapons,
  weaponsTable,
}: {
  chassis: ChassisDef | null | undefined;
  size?: number;
  heat?: number;
  className?: string;
  weapons?: Parameters<typeof MechSilhouette>[0]['weapons'];
  weaponsTable?: Parameters<typeof MechSilhouette>[0]['weaponsTable'];
}) {
  const src = hangarArtUrl(chassis?.id);
  if (src) {
    return (
      <img
        className={`hangar-art ${className}`.trim()}
        src={src}
        alt={chassis?.name ?? 'Mech'}
        width={size}
        height={size}
        draggable={false}
        style={{
          width: size,
          height: size,
          objectFit: 'contain',
          imageRendering: 'pixelated',
        }}
      />
    );
  }
  return (
    <MechSilhouette
      chassis={chassis ?? null}
      heat={heat}
      size={size}
      weapons={weapons}
      weaponsTable={weaponsTable}
      className={className}
    />
  );
}
