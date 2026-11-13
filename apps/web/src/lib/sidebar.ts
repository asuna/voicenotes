/**
 * Width of the workspace sidebar rail (px).
 *
 * Every page renders its navigation column at the same width so moving between
 * /home and /sessions never shifts the content: the standalone rail
 * (`app-sidebar.tsx`) and the merged nav + session-list column
 * (`sessions/sessions-workspace.tsx`) both read these values.
 */
export const SIDEBAR_WIDTH = {
  /** md+ rail, expanded. */
  expanded: 232,
  /** md+ rail, collapsed to icons (standalone rail only). */
  collapsed: 64,
} as const;
