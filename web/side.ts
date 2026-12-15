// To-dos beside a task (docs/todos.md "Beside a task"): the person keeps a task's chat open and has the whole To-dos
// page next to it, half and half. ⌘J shows the to-dos there; the same key again hides them. The choice and the width stay when another task opens and after a reload (this
// device, local storage `side` and `sideWidth`). Pure rules, tested in side.test.ts.

/** Whether the to-dos showed beside the task (local storage `side`). */
export function readSide(v: string | null): boolean {
  return v === 'todos';
}

/** The side's share of the room right of the sidebar, from a drag: at least 30 %, at most 70 %; anything else 50 %. */
export function clampShare(v: number): number {
  return Number.isFinite(v) && v > 0 ? Math.min(0.7, Math.max(0.3, v)) : 0.5;
}

/** The count on the side's head: the same as the sidebar's To-dos row, my open ones (web/issues.ts `myOpenCount`). */
export { myOpenCount as openTodoCount } from './issues.ts';
