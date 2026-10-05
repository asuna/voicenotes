export type WorkspaceKind = 'personal' | 'team';
export type MembershipRole = 'owner' | 'admin' | 'member';

export interface CurrentUser {
  id: string;
  email: string;
  displayName: string;
  locale: 'zh' | 'en';
  isSystemAdmin: boolean;
}

export interface WorkspaceContext {
  workspaceId: string;
  workspaceKind: WorkspaceKind;
  role: MembershipRole;
}

/**
 * Instance-wide authority (System Administrator) is deliberately separate from
 * workspace membership authority.
 */
export function isSystemAdmin(user: CurrentUser): boolean {
  return user.isSystemAdmin;
}

export function canManageWorkspaceSettings(ctx: WorkspaceContext): boolean {
  return ctx.role === 'owner' || ctx.role === 'admin';
}

export function canAccessWorkspace(_ctx: WorkspaceContext): boolean {
  return true;
}

export const UI_LOCALES = ['zh', 'en'] as const;
export type UiLocale = (typeof UI_LOCALES)[number];

export function isUiLocale(value: unknown): value is UiLocale {
  return value === 'zh' || value === 'en';
}
