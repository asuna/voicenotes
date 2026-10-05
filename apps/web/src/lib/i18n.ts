import type { UiLocale } from '@voicenotes/domain';

export const LOCALE_COOKIE = 'vn_locale';
export const THEME_COOKIE = 'vn_theme';
export type ThemePreference = 'light' | 'dark' | 'system';

interface Dict {
  appName: string;
  tagline: string;
  nav: { home: string; sessions: string; todos: string; settings: string };
  a11y: { skipToContent: string };
  theme: { label: string; light: string; dark: string; system: string };
  language: { label: string; zh: string; en: string };
  init: {
    title: string;
    description: string;
    displayName: string;
    email: string;
    password: string;
    passwordHint: string;
    submit: string;
    submitting: string;
    alreadyInitialized: string;
  };
  login: { title: string; email: string; password: string; submit: string; submitting: string };
  errors: {
    invalid_credentials: string;
    validation_error: string;
    rate_limited: string;
    network: string;
    fallback: string;
  };
  home: {
    title: string;
    uploadCta: string;
    uploadHint: string;
    recent: string;
    empty: string;
  };
  sessions: { title: string; empty: string };
  todos: { title: string; empty: string };
  settings: { title: string; account: string; appearance: string; admin: string; workspace: string };
  logout: string;
}

const zh: Dict = {
  appName: '语音纪要',
  tagline: '把录音变成可检索、可修订、可分享的文字成果',
  nav: { home: '首页', sessions: '语音会话', todos: '待办事项', settings: '设置' },
  a11y: { skipToContent: '跳到主要内容' },
  theme: { label: '主题', light: '浅色', dark: '深色', system: '跟随系统' },
  language: { label: '界面语言', zh: '中文', en: 'English' },
  init: {
    title: '初始化 Voice Notes',
    description: '创建唯一的管理员账号。此操作只能执行一次。',
    displayName: '显示名',
    email: '邮箱',
    password: '密码',
    passwordHint: '至少 10 个字符',
    submit: '初始化实例',
    submitting: '正在初始化…',
    alreadyInitialized: '此实例已初始化。',
  },
  login: {
    title: '登录',
    email: '邮箱',
    password: '密码',
    submit: '登录',
    submitting: '正在登录…',
  },
  errors: {
    invalid_credentials: '邮箱或密码不正确。',
    validation_error: '输入有误，请检查后重试。',
    rate_limited: '尝试过于频繁，请稍后再试。',
    network: '网络错误，请重试。',
    fallback: '操作失败，请重试。',
  },
  home: {
    title: '首页',
    uploadCta: '上传录音',
    uploadHint: '上传功能将在下一个版本可用。',
    recent: '最近的语音会话',
    empty: '还没有语音会话。',
  },
  sessions: { title: '语音会话', empty: '还没有语音会话。' },
  todos: { title: '待办事项', empty: '还没有待办事项。' },
  settings: {
    title: '设置',
    account: '账号',
    appearance: '外观',
    admin: '系统管理',
    workspace: '工作空间',
  },
  logout: '退出登录',
};

const en: Dict = {
  appName: 'Voice Notes',
  tagline: 'Turn spoken recordings into searchable, editable, shareable text',
  nav: { home: 'Home', sessions: 'Voice Sessions', todos: 'Action Items', settings: 'Settings' },
  a11y: { skipToContent: 'Skip to main content' },
  theme: { label: 'Theme', light: 'Light', dark: 'Dark', system: 'System' },
  language: { label: 'Interface language', zh: '中文', en: 'English' },
  init: {
    title: 'Initialize Voice Notes',
    description: 'Create the single administrator account. This can only be done once.',
    displayName: 'Display name',
    email: 'Email',
    password: 'Password',
    passwordHint: 'At least 10 characters',
    submit: 'Initialize instance',
    submitting: 'Initializing…',
    alreadyInitialized: 'This instance is already initialized.',
  },
  login: {
    title: 'Sign in',
    email: 'Email',
    password: 'Password',
    submit: 'Sign in',
    submitting: 'Signing in…',
  },
  errors: {
    invalid_credentials: 'Email or password is incorrect.',
    validation_error: 'Some input is invalid. Please check and try again.',
    rate_limited: 'Too many attempts. Try again later.',
    network: 'Network error. Please try again.',
    fallback: 'Something went wrong. Please try again.',
  },
  home: {
    title: 'Home',
    uploadCta: 'Upload recording',
    uploadHint: 'Uploading arrives in the next milestone.',
    recent: 'Recent voice sessions',
    empty: 'No voice sessions yet.',
  },
  sessions: { title: 'Voice Sessions', empty: 'No voice sessions yet.' },
  todos: { title: 'Action Items', empty: 'No action items yet.' },
  settings: {
    title: 'Settings',
    account: 'Account',
    appearance: 'Appearance',
    admin: 'System administration',
    workspace: 'Workspace',
  },
  logout: 'Sign out',
};

export const dictionaries: Record<UiLocale, Dict> = { zh, en };

export type Dictionary = Dict;

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}
