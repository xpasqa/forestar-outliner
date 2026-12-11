import type { ComponentType } from "react";
import {
  ArrowsOutSimpleIcon,
  ArrowsSplitIcon,
  CalendarBlankIcon,
  CaretRightIcon,
  CheckIcon,
  ClipboardTextIcon,
  CompassIcon,
  CopyIcon,
  DotsThreeIcon,
  EyeIcon,
  EyeSlashIcon,
  FlagIcon,
  GearSixIcon,
  HouseIcon,
  KanbanIcon,
  ListIcon,
  ListChecksIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  SidebarSimpleIcon,
  SparkleIcon,
  SunIcon,
  TrashIcon,
  TreeStructureIcon,
  WarningCircleIcon,
  XIcon,
  type IconProps,
  type IconWeight,
} from "@phosphor-icons/react";

/**
 * App icons, from Phosphor (light weight: thin, rounded strokes).
 * Call sites use short names so the icon set can change in one place.
 */
const ICONS: Record<string, ComponentType<IconProps>> = {
  chevron: CaretRightIcon,
  check: CheckIcon,
  x: XIcon,
  sparkle: SparkleIcon,
  calendar: CalendarBlankIcon,
  flag: FlagIcon,
  home: HouseIcon,
  sun: SunIcon,
  alert: WarningCircleIcon,
  list: ListChecksIcon,
  eye: EyeIcon,
  eyeOff: EyeSlashIcon,
  section: TreeStructureIcon,
  compass: CompassIcon,
  split: ArrowsSplitIcon,
  search: MagnifyingGlassIcon,
  plus: PlusIcon,
  board: KanbanIcon,
  gear: GearSixIcon,
  menu: ListIcon,
  panel: SidebarSimpleIcon,
  more: DotsThreeIcon,
  zoom: ArrowsOutSimpleIcon,
  copy: CopyIcon,
  clipboard: ClipboardTextIcon,
  trash: TrashIcon,
};

// Tiny marks need a little more weight to stay crisp.
const WEIGHT: Record<string, IconWeight> = { check: "bold", more: "bold", chevron: "regular", x: "regular" };

export function Icon({ name, size = 16, weight }: { name: string; size?: number; weight?: IconWeight }) {
  const C = ICONS[name];
  if (!C) return null;
  return <C size={size} weight={weight ?? WEIGHT[name] ?? "light"} aria-hidden />;
}
