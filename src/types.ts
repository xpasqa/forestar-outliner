export type Priority = 1 | 2 | 3 | 4;
export type AiAction = "guide" | "breakdown" | "explore";
export type View = "home" | "outline" | "today" | "week" | "board" | "p1" | "overdue" | "all" | "logbook";

export interface OutlineNode {
  id: string;
  text: string;
  parentId: string | null;
  children: string[];
  collapsed?: boolean;
  /** This bullet is a task (has a checkbox). */
  todo?: boolean;
  done?: boolean;
  /** In progress (Kanban "Doing" column). Cleared when the task is done. */
  doing?: boolean;
  priority?: Priority;
  /** Due date, YYYY-MM-DD. */
  due?: string;
  /** Day the todo was completed, YYYY-MM-DD (shown in the Logbook). */
  doneOn?: string;
  /** Moved out of the outline into the Logbook. */
  logged?: boolean;
  /** A trunk's chosen colour (TRUNK_COLORS name); unset = automatic. */
  color?: string;
  /** Todo section: children become tasks and progress is shown. */
  section?: boolean;
  /** AI draft not yet accepted. */
  ghost?: { batch: string; action: AiAction };
  createdAt: number;
}

export type Status = "todo" | "doing" | "done";

export type Nodes = Record<string, OutlineNode>;

export const ROOT = "root";
/** The Vault trunk: hidden everywhere until unlocked with the Vault PIN. Same id on every device. */
export const VAULT = "vault";
