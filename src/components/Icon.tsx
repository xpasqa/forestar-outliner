import type { ComponentType } from "react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ArrowUUpLeftIcon,
  ArrowUUpRightIcon,
  ArrowsOutSimpleIcon,
  ArrowsSplitIcon,
  CalendarBlankIcon,
  CaretLeftIcon,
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
  KeyboardIcon,
  LockSimpleIcon,
  NotebookIcon,
  ColumnsIcon,
  ListIcon,
  ListChecksIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  SidebarSimpleIcon,
  SparkleIcon,
  SunIcon,
  TextIndentIcon,
  TextOutdentIcon,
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
  board: ColumnsIcon,
  gear: GearSixIcon,
  menu: ListIcon,
  panel: SidebarSimpleIcon,
  more: DotsThreeIcon,
  zoom: ArrowsOutSimpleIcon,
  copy: CopyIcon,
  clipboard: ClipboardTextIcon,
  trash: TrashIcon,
  indent: TextIndentIcon,
  outdent: TextOutdentIcon,
  undo: ArrowUUpLeftIcon,
  redo: ArrowUUpRightIcon,
  up: ArrowUpIcon,
  down: ArrowDownIcon,
  keyboard: KeyboardIcon,
  back: CaretLeftIcon,
  logbook: NotebookIcon,
  lock: LockSimpleIcon,
};

// Tiny marks need a little more weight to stay crisp.
const WEIGHT: Record<string, IconWeight> = { check: "bold", more: "bold", chevron: "regular", x: "regular" };

export function Icon({ name, size = 16, weight }: { name: string; size?: number; weight?: IconWeight }) {
  const C = ICONS[name];
  if (!C) return null;
  return <C size={size} weight={weight ?? WEIGHT[name] ?? "light"} aria-hidden />;
}
