import type { Tile } from '@byabsayi/shared';
import {
  CircleQuestionMark,
  Coffee,
  Droplets,
  Fence,
  Flag,
  Gift,
  Plane,
  ReceiptIndianRupee,
  Siren,
  TrainFront,
  Zap,
  type LucideIcon,
} from 'lucide-react';

const ICONS: Partial<Record<Tile['type'], { icon: LucideIcon; color: string }>> = {
  RAILWAY: { icon: TrainFront, color: '#1d2a2a' },
  AIRPORT: { icon: Plane, color: '#2d4fa1' },
  UTILITY: { icon: Droplets, color: '#1f79b0' },
  TAX: { icon: ReceiptIndianRupee, color: '#c8362b' },
  START: { icon: Flag, color: '#1f8a55' },
  JAIL: { icon: Fence, color: '#8b5a3c' },
  CLUB: { icon: Coffee, color: '#8b5a3c' },
  GO_TO_JAIL: { icon: Siren, color: '#c8362b' },
  CHANCE: { icon: CircleQuestionMark, color: '#b36b00' },
  COMMUNITY_CHEST: { icon: Gift, color: '#9d2f6b' },
};
const ELECTRICITY_TILE_ID = 11;

export function TileIcon({ tile, className }: { tile: Tile; className: string }) {
  const entry = tile.id === ELECTRICITY_TILE_ID ? { icon: Zap, color: '#b36b00' } : ICONS[tile.type];
  if (!entry) return null;
  const Icon = entry.icon;
  return <Icon aria-hidden className={`flex-none ${className}`} style={{ color: entry.color }} strokeWidth={2.2} />;
}
