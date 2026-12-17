import type { UiLocale } from '@voicenotes/domain';

export const LOCALE_COOKIE = 'vn_locale';
export const THEME_COOKIE = 'vn_theme';
export type ThemePreference = 'light' | 'dark' | 'system';

interface Dict {
  appName: string;
  tagline: string;
  nav: { home: string; sessions: string; ask: string; settings: string };
  a11y: { skipToContent: string };
  shell: {
    collapse: string;
    expand: string;
    changelog: string;
    currentVersion: string;
    build: string;
    noChanges: string;
    copyCommit: string;
    commitCopied: string;
    copyFailed: string;
  };
  updates: { available: string; body: string; action: string; dismiss: string };
  theme: {
    label: string;
    light: string;
    dark: string;
    system: string;
    switchToLight: string;
    switchToDark: string;
  };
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
  login: {
    title: string;
    email: string;
    password: string;
    submit: string;
    submitting: string;
    createAccount: string;
    google: string;
    divider: string;
    mfaTitle: string;
    mfaHint: string;
    mfaCode: string;
    mfaSubmit: string;
    mfaSubmitting: string;
    mfaBack: string;
  };
  register: { title: string; description: string; displayName: string; email: string; password: string; passwordHint: string; submit: string; submitting: string; backToLogin: string; closed: string; showPassword: string; hidePassword: string; privacyHint: string };
  identity: { personalWorkspace: string; isolationHint: string; providerHint: string };
  workspaces: {
    switcherLabel: string;
    personalBadge: string;
    teamBadge: string;
    memberCount: string;
    createTitle: string;
    createNamePlaceholder: string;
    createSubmit: string;
    creating: string;
    createFailed: string;
    membersTitle: string;
    membersAddHint: string;
    searchLabel: string;
    searchPlaceholder: string;
    searchNoResults: string;
    searching: string;
    searchFailed: string;
    memberBadge: string;
    disabledBadge: string;
    clearSelected: string;
    emailLabel: string;
    roleLabel: string;
    roleOwner: string;
    roleAdmin: string;
    roleMember: string;
    addSubmit: string;
    adding: string;
    youBadge: string;
    makeOwner: string;
    makeOwnerConfirm: string;
    removeMember: string;
    removeConfirm: string;
    leaveWorkspace: string;
    leaveConfirm: string;
    rename: string;
    renameSave: string;
    personalHint: string;
    actionFailed: string;
    memberAdded: string;
    memberRemoved: string;
    roleChanged: string;
    ownershipTransferred: string;
  };
  errors: {
    invalid_credentials: string;
    invalid_mfa_code: string;
    mfa_challenge_invalid: string;
    validation_error: string;
    rate_limited: string;
    network: string;
    fallback: string;
    google_not_configured: string;
    google_state_invalid: string;
    google_exchange_failed: string;
    google_email_unverified: string;
    google_registration_disabled: string;
    google_account_disabled: string;
  };
  home: {
    title: string;
    uploadCta: string;
    uploaded: string;
    uploadHint: string;
    selectAll: string;
    selectRow: string;
    selectedN: string;
    deleteSelected: string;
    viewAll: string;
    vsLastMonth: string;
    recorderSub: string;
    dropTitle: string;
    recent: string;
    empty: string;
    noMatchForFilter: string;
    kpiSessions: string;
    kpiSessionsHint: string;
    kpiDuration: string;
    kpiDurationHint: string;
    kpiHours: string;
    kpiShares: string;
    kpiSharesHint: string;
    railLive: string;
    railTasks: string;
    railLiveEmpty: string;
    railShares: string;
    shareViews: string;
    shareExpiresIn: string;
    fileLabel: string;
    fileHint: string;
    optionsTitle: string;
    transcriptLanguage: string;
    languageAuto: string;
    speakerMode: string;
    speakerAuto: string;
    speakerOn: string;
    speakerOff: string;
    expectedSpeakers: string;
    expectedSpeakersHint: string;
    noteLanguage: string;
    noteLanguageNone: string;
    autoNote: string;
    providerUsing: string;
    providerMissing: string;
    providerMissingDetail: string;
    selectedFile: string;
    uploading: string;
    uploadError: string;
    gotoSessions: string;
    progress: string;
    pause: string;
    resume: string;
    cancelUpload: string;
    uploadStart: string;
    cancel: string;
    cancelled: string;
    resumableFound: string;
    resumeUpload: string;
    discardUpload: string;
    recorderCta: string;
    recorderHint: string;
    recorderRequesting: string;
    recorderPaused: string;
    recorderFinishing: string;
    recorderStop: string;
    recorderDiscard: string;
    recorderDiscardConfirm: string;
    recorderUnsupported: string;
    recorderFailed: string;
    recorderUploaded: string;
    recorderAutoOptions: string;
    micStart: string;
    micRecording: string;
    micDenied: string;
    micNoDevice: string;
    micFilePrefix: string;
    systemStart: string;
    loopbackRecording: string;
    loopbackNoAudio: string;
    loopbackDenied: string;
    loopbackFilePrefix: string;
  };
  sessions: {
    title: string;
    empty: string;
    selectHint: string;
    searchPlaceholder: string;
    upload: string;
    record: string;
    filterAll: string;
    filterActive: string;
    filterDone: string;
    speakers: string;
    createdAt: string;
    status: string;
    filter: string;
    quickShare: string;
    statusLabels: Record<string, string>;
    duration: string;
    size: string;
    recording: string;
    processingSettings: string;
    transcriptPending: string;
    open: string;
    editTitle: string;
    saveTitle: string;
    deleteSession: string;
    deleteConfirm: string;
    deleteFailed: string;
    titleSaved: string;
    tagsUpdated: string;
    tagsUpdateFailed: string;
    deleteTag: string;
    deleteTagConfirm: string;
    deleteConfirmAction: string;
    tagDeleted: string;
    tagDeleteFailed: string;
    sessionDeleted: string;
    sessionMoved: string;
    titleRequired: string;
    titleSaveFailed: string;
    move: string;
    moveTo: string;
    more: string;
    editTags: string;
    tagPlaceholder: string;
    tagAdd: string;
    moveFailed: string;
    moveToWorkspace: string;
    moveBack: string;
    movedToWorkspace: string;
    quickExport: string;
    exportText: string;
    copyToClipboard: string;
    copied: string;
    copyFailed: string;
    exportFailed: string;
    share: string;
  };
  hotwords: {
    title: string;
    hint: string;
    placeholder: string;
    save: string;
    saving: string;
    saved: string;
    readOnlyHint: string;
  };
  mindmap: {
    title: string;
    empty: string;
    stale: string;
    generate: string;
    regenerate: string;
    generating: string;
    generateFailed: string;
    exportMd: string;
    exportMermaid: string;
    exportPng: string;
    includeTimes: string;
    includeTimesHint: string;
    exportFailed: string;
    collapseAll: string;
    widen: string;
    widenExit: string;
    fullscreen: string;
    fullscreenExit: string;
    expandAll: string;
    zoomIn: string;
    zoomOut: string;
    zoomReset: string;
    hint: string;
    jumpTo: string;
  };
  imgsummary: {
    title: string;
    empty: string;
    stale: string;
    generate: string;
    regenerate: string;
    generating: string;
    generateFailed: string;
    exportPng: string;
    exportFailed: string;
    busy: string;
    noTranscript: string;
    noPoster: string;
  };
  ask: {
    tab: string;
    title: string;
    sessionTitle: string;
    sessionHint: string;
    workspaceTitle: string;
    workspaceHint: string;
    placeholder: string;
    send: string;
    stop: string;
    thinking: string;
    retrieving: string;
    indexing: string;
    sources: string;
    sourceTranscript: string;
    sourceNote: string;
    emptySession: string;
    emptyWorkspace: string;
    error: string;
    notConfigured: string;
    suggestionsSession: string[];
    suggestionsWorkspace: string[];
    disclaimer: string;
    exportChat: string;
    exporting: string;
    exportFailed: string;
    uncitedSources: string;
    showUncitedSources: string;
    hideUncitedSources: string;
    playMoment: string;
  };
  settings: {
    title: string;
    account: string;
    appearance: string;
    admin: string;
    workspace: string;
    tabAccount: string;
    tabWorkspace: string;
    changePasswordTitle: string;
    changePasswordHint: string;
    confirmPassword: string;
    passwordMismatch: string;
    currentPasswordWrong: string;
    passwordChanged: string;
    passwordChangedHint: string;
    changePassword: string;
    changingPassword: string;
    mfa: {
      title: string;
      description: string;
      statusEnabled: string;
      statusDisabled: string;
      recoveryRemaining: string;
      enable: string;
      setupHint: string;
      scanHint: string;
      manualKey: string;
      codeLabel: string;
      codeHint: string;
      confirm: string;
      confirming: string;
      cancel: string;
      recoveryTitle: string;
      recoveryHint: string;
      copyCodes: string;
      copied: string;
      disableTitle: string;
      disableHint: string;
      password: string;
      disable: string;
      disabling: string;
      noPassword: string;
      successEnabled: string;
      successDisabled: string;
    };
    apiTokens: {
      title: string;
      description: string;
      name: string;
      namePlaceholder: string;
      scope: string;
      scopeRead: string;
      scopeFull: string;
      scopeReadHint: string;
      scopeFullHint: string;
      expiry: string;
      expiryHint: string;
      create: string;
      creating: string;
      listEmpty: string;
      created: string;
      lastUsed: string;
      neverUsed: string;
      expires: string;
      neverExpires: string;
      rotate: string;
      rotating: string;
      revoke: string;
      revoking: string;
      confirmRevoke: string;
      confirmCancel: string;
      secretHint: string;
      hideSecret: string;
      copy: string;
      copied: string;
      usage: string;
      actionFailed: string;
      nameRequired: string;
    };
    ask: {
      title: string;
      description: string;
      mode: string;
      keyword: string;
      keywordHint: string;
      vector: string;
      vectorHint: string;
      save: string;
      saving: string;
      saved: string;
      reindex: string;
      reindexing: string;
      reindexed: string;
      embeddingMissing: string;
      adminOnly: string;
    };
  };
  providers: {
    title: string;
    description: string;
    transcription: string;
    transcriptionFallback: string;
    summaryFallback: string;
    fallbackHint: string;
    summary: string;
    embedding: string;
    provider: string;
    model: string;
    baseUrl: string;
    credential: string;
    credentialHint: string;
    validate: string;
    validateHint: string;
    save: string;
    clear: string;
    saving: string;
    validating: string;
    savedOk: string;
    validatedOk: string;
    clearedOk: string;
    stored: string;
    notConfigured: string;
  };
  versions: {
    title: string;
    open: string;
    hint: string;
    empty: string;
    current: string;
    preview: string;
    restore: string;
    restoring: string;
    restored: string;
    failed: string;
    close: string;
    sources: Record<'transcribed' | 'generated' | 'edited' | 'accepted' | 'restored', string>;
  };
  docs: {
    title: string;
  };
  ops: {
    health: string;
    usage: string;
    logs: string;
    queue: string;
    recordings: string;
    users: string;
    registrationHint: string;
    diagnostics: {
      title: string;
      providerDebug: string;
      hint: string;
      command: string;
      on: string;
      off: string;
      followingEnv: string;
      followEnv: string;
    };
    enableRegistration: string;
    disableRegistration: string;
    registrationIsEnabled: string;
    registrationIsDisabled: string;
    createUser: string;
    displayName: string;
    email: string;
    password: string;
    locale: string;
    userCreated: string;
    emailExists: string;
    systemAdmin: string;
    disabled: string;
    disableUser: string;
    enableUser: string;
    cannotDisable: string;
    description: string;
    registrationTitle: string;
    registrationOpenHint: string;
    registrationClosedHint: string;
    createHint: string;
    passwordHint: string;
    creating: string;
    saving: string;
    userList: string;
    searchUsers: string;
    filterStatus: string;
    allUsers: string;
    active: string;
    noUsers: string;
    clearFilters: string;
    disableTitle: string;
    disableHint: string;
    cancel: string;
    userDisabled: string;
    userEnabled: string;
    resetPassword: string;
    resetTitle: string;
    resetHint: string;
    resetConfirm: string;
    resetting: string;
    resetDone: string;
    resetPasswordLabel: string;
    resetCopy: string;
    resetCopied: string;
    resetOnce: string;
    resetSessions: string;
    resetClose: string;
    mfaEnabled: string;
    resetMfa: string;
    resetMfaTitle: string;
    resetMfaHint: string;
    resetMfaConfirm: string;
    resettingMfa: string;
    mfaResetDone: string;
    system: string;
    google: {
      title: string;
      hint: string;
      clientId: string;
      clientSecret: string;
      secretSaved: string;
      secretEmpty: string;
      enabled: string;
      save: string;
      saving: string;
      saved: string;
      clear: string;
      cleared: string;
      redirectUri: string;
      copy: string;
      copied: string;
      sourceEnvironment: string;
      sourceDatabase: string;
      sourceNone: string;
      envHint: string;
      writeOnlyHint: string;
    };
  };
  logs: {
    title: string;
    hint: string;
    source: string;
    requests: string;
    failures: string;
    time: string;
    level: string;
    request: string;
    status: string;
    duration: string;
    actor: string;
    workspace: string;
    stage: string;
    provider: string;
    error: string;
    session: string;
    anonymous: string;
    instanceScope: string;
    searchPlaceholder: string;
    pathPlaceholder: string;
    path: string;
    method: string;
    from: string;
    to: string;
    clearFilters: string;
    allLevels: string;
    allStatuses: string;
    allMethods: string;
    allStages: string;
    allProviders: string;
    allErrors: string;
    allWorkspaces: string;
    emptyRequests: string;
    emptyFailures: string;
    pageInfo: string;
    pageSize: string;
    prev: string;
    next: string;
    stages: { transcription: string; summary: string };
  };
  audit: {
    title: string;
    hint: string;
    time: string;
    action: string;
    actor: string;
    workspace: string;
    summary: string;
    resource: string;
    searchPlaceholder: string;
    allActions: string;
    clearFilters: string;
    empty: string;
    instanceScope: string;
    unknownActor: string;
    pageInfo: string;
    pageSize: string;
    prev: string;
    next: string;
    actions: Record<string, string>;
  };
  quickCreate: {
    uploadTitle: string;
    uploadHint: string;
    recordTitle: string;
    recordHint: string;
    close: string;
  };
  notifications: {
    title: string;
    empty: string;
    markRead: string;
    dismiss: string;
    dismissAll: string;
  };
  transcriptEdit: {
    edit: string;
    save: string;
    cancel: string;
    merge: string;
    renameSpeaker: string;
    staleNote: string;
    regenerateNote: string;
    regenerateNoteHint: string;
    conflict: string;
  };
  note: {
    title: string;
    empty: string;
    generatedFrom: string;
    edit: string;
    save: string;
    saving: string;
    saved: string;
    conflict: string;
    reload: string;
    generate: string;
    generating: string;
    generateHint: string;
    noteLanguage: string;
  };
  notePreview: {
    regenerate: string;
    generating: string;
    title: string;
    sourceRevision: string;
    accept: string;
    reject: string;
    acceptStale: string;
    confirmStale: string;
    stale: string;
    alreadyRunning: string;
  };
  export: {
    title: string;
    hint: string;
    choose: string;
    format: string;
    content: string;
    note: string;
    transcript: string;
    both: string;
    markdown: string;
    plainText: string;
    pdf: string;
    word: string;
    html: string;
    json: string;
    srt: string;
    timestamps: string;
    download: string;
  };
  share: {
    title: string;
    hint: string;
    includeTranscript: string;
    includeAudio: string;
    password: string;
    passwordHint: string;
    expiresAt: string;
    create: string;
    creating: string;
    copy: string;
    copied: string;
    revoke: string;
    revoked: string;
    expired: string;
    active: string;
    accessCount: string;
    noShares: string;
    linkReady: string;
    createFailed: string;
    cancel: string;
    delete: string;
    deleteFailed: string;
    passwordProtected: string;
    existingShares: string;
    linkColumn: string;
    showLink: string;
    hideLink: string;
    createdColumn: string;
    expiresColumn: string;
    audioColumn: string;
    actionsColumn: string;
    neverExpires: string;
    pageInfo: string;
    pageSizeLabel: string;
    prev: string;
    next: string;
    publicTitle: string;
    unlock: string;
    passwordRequired: string;
    wrongPassword: string;
    unavailable: string;
    speaker: string;
    time: string;
    downloadPdf: string;
    downloadWord: string;
    downloadSrt: string;
    exportFailed: string;
    downloadText: string;
    downloadMarkdown: string;
    readOnly: string;
    publicHint: string;
    noteTitle: string;
    transcriptTitle: string;
    contents: string;
    loading: string;
    unavailableTitle: string;
    loadFailedTitle: string;
    loadFailed: string;
    rateLimited: string;
    contactOwner: string;
    retry: string;
    accessPassword: string;
    passwordHelp: string;
    unlocking: string;
    emptyTitle: string;
    emptyContent: string;
    emptyNote: string;
    emptyTranscript: string;
    noteTable: string;
    completedItem: string;
    openItem: string;
    language: string;
    showTimestamps: string;
    exportFormat: string;
    downloading: string;
    downloadTranscript: string;
    privacyHint: string;
    privacyHintAudio: string;
  };
  player: {
    title: string;
    play: string;
    pause: string;
    back10: string;
    forward10: string;
    speed: string;
    jumpTo: string;
    filterSpeakers: string;
    renameSpeakerHint: string;
    recordingMissing: string;
    onlySelected: string;
    clearSpeakerFilter: string;
    searchTranscript: string;
    searchNoMatch: string;
    prevMatch: string;
    nextMatch: string;
    seekSlider: string;
  };
  processing: {
    stageFailed: string;
    providerUsed: string;
    detectedLanguage: string;
    transcribing: string;
    retry: string;
    cancel: string;
    cancelNote: string;
    cancelling: string;
    cancelled: string;
    effectiveProvider: string;
    configuredProvider: string;
    providerNotConfigured: string;
    transcriptionDuration: string;
    retranscribe: string;
    retranscribeHint: string;
    retranscribing: string;
    retranscribeQueued: string;
    noteDuration: string;
  };
  logout: string;
}

const zh: Dict = {
  appName: '语音摘要',
  tagline: '把录音变成可检索、可修订、可分享的文字成果',
  nav: { home: '首页', sessions: '语音会话', ask: '问答', settings: '设置' },
  shell: {
    collapse: '收起侧边栏',
    expand: '展开侧边栏',
    changelog: '更新记录',
    currentVersion: '当前版本',
    build: '构建',
    noChanges: '暂无更新记录。',
    copyCommit: '复制提交哈希',
    commitCopied: '已复制提交哈希',
    copyFailed: '复制失败，请手动选择哈希',
  },
  updates: {
    available: '发现新版本',
    body: '界面已更新,刷新后即可使用最新版本。',
    action: '立即刷新',
    dismiss: '稍后',
  },
  a11y: { skipToContent: '跳到主要内容' },
  theme: {
    label: '主题',
    light: '浅色',
    dark: '深色',
    system: '跟随系统',
    switchToLight: '切换到浅色',
    switchToDark: '切换到深色',
  },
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
    createAccount: '注册用户',
    google: '使用 Google 账号登录',
    divider: '或',
    mfaTitle: '两步验证',
    mfaHint: '输入身份验证器中的 6 位验证码，或使用一个恢复码。',
    mfaCode: '验证码或恢复码',
    mfaSubmit: '验证并登录',
    mfaSubmitting: '正在验证…',
    mfaBack: '返回上一步',
  },
  register: {
    title: '注册用户',
    description: '注册后将获得独立的个人工作空间。',
    displayName: '显示名',
    email: '邮箱',
    password: '密码',
    passwordHint: '至少 10 个字符',
    submit: '注册',
    submitting: '正在注册…',
    backToLogin: '返回登录',
    closed: '公开注册已关闭，请联系系统管理员创建用户，或返回登录。',
    showPassword: '显示密码',
    hidePassword: '隐藏密码',
    privacyHint: '同一实例中的其他用户不会因此获得你工作空间的访问权限。',
  },
  identity: {
    personalWorkspace: '个人工作空间',
    isolationHint: '这里的语音会话、摘要和标签属于你的个人工作空间，不与其他用户共享。',
    providerHint: '转录和摘要使用实例默认供应商。需要调整供应商配置时，请联系系统管理员。',
  },
  workspaces: {
    switcherLabel: '工作区',
    personalBadge: '个人',
    teamBadge: '团队',
    memberCount: '{n} 名成员',
    createTitle: '新建工作区',
    createNamePlaceholder: '例如：产品团队',
    createSubmit: '创建',
    creating: '创建中…',
    createFailed: '创建工作区失败，请重试。',
    membersTitle: '成员',
    membersAddHint: '添加实例中已注册的用户。',
    searchLabel: '成员搜索',
    searchPlaceholder: '输入邮箱或姓名搜索已注册用户…',
    searchNoResults: '未找到匹配的已注册用户',
    searching: '搜索中…',
    searchFailed: '搜索失败，请重试。',
    memberBadge: '已是成员',
    disabledBadge: '已禁用',
    clearSelected: '清除已选用户',
    emailLabel: '邮箱',
    roleLabel: '角色',
    roleOwner: '所有者',
    roleAdmin: '管理员',
    roleMember: '成员',
    addSubmit: '添加',
    adding: '添加中…',
    youBadge: '你',
    makeOwner: '转让所有权',
    makeOwnerConfirm: '将该工作区的所有权转让给此成员？你将变为管理员。',
    removeMember: '移除',
    removeConfirm: '将该成员移出此工作区？',
    leaveWorkspace: '退出工作区',
    leaveConfirm: '退出后将失去对该工作区内容的访问权限，确定退出？',
    rename: '重命名',
    renameSave: '保存',
    personalHint: '个人工作区仅限本人使用；创建团队工作区即可与他人协作。',
    actionFailed: '操作失败，请重试。',
    memberAdded: '已添加成员。',
    memberRemoved: '已移除成员。',
    roleChanged: '角色已更新。',
    ownershipTransferred: '所有权已转让。',
  },
  errors: {
    invalid_credentials: '邮箱或密码不正确。',
    invalid_mfa_code: '验证码或恢复码不正确。',
    mfa_challenge_invalid: '验证已过期，请重新登录。',
    validation_error: '输入有误，请检查后重试。',
    rate_limited: '尝试过于频繁，请稍后再试。',
    network: '网络错误，请重试。',
    fallback: '操作失败，请重试。',
    google_not_configured: 'Google 登录尚未配置。',
    google_state_invalid: 'Google 登录已过期，请重试。',
    google_exchange_failed: 'Google 登录未完成，请重试。',
    google_email_unverified: '该 Google 邮箱尚未验证，无法登录。',
    google_registration_disabled: '该 Google 邮箱没有账号，且公开注册已关闭。',
    google_account_disabled: '该账号已被停用，请联系系统管理员。',
  },
  home: {
    title: '首页',
    uploadCta: '上传录音',
    uploaded: '上传完成，正在后台转写。',
    uploadHint: '支持 MP3、M4A、WAV、OGG、FLAC、MP4、MOV 和 WebM。',
    selectAll: '全选',
    selectRow: '选择「{title}」',
    selectedN: '已选 {n} 项',
    deleteSelected: '删除所选',
    viewAll: '全部 {n} 条',
    vsLastMonth: '较上月',
    recorderSub: '麦克风或系统内录 · 实时上传 · 边录边转',
    dropTitle: '拖拽音频 / 视频到此处，或点击选择文件',
    recent: '最近的语音会话',
    noMatchForFilter: '当前筛选没有匹配的会话。',
    empty: '还没有语音会话。',
    kpiSessions: '本月会话',
    kpiSessionsHint: '近 30 天',
    kpiDuration: '本月时长',
    kpiDurationHint: '近 30 天合计',
    kpiHours: '小时',
    kpiShares: '有效分享',
    kpiSharesHint: '未撤销且未过期',
    railLive: '进行中',
    railTasks: '{count} 个任务',
    railLiveEmpty: '队列空闲',
    railShares: '最近分享',
    shareViews: '{views} 次查看',
    shareExpiresIn: '{expires}天后失效',
    fileLabel: '选择文件',
    fileHint: '最长 6 小时、最大 2 GB。',
    optionsTitle: '处理选项',
    transcriptLanguage: '转录语言',
    languageAuto: '自动检测',
    speakerMode: '说话人分离',
    speakerAuto: '自动',
    speakerOn: '开启',
    speakerOff: '关闭',
    expectedSpeakers: '预计说话人数（可选）',
    expectedSpeakersHint: '仅向支持该能力的供应商提供提示。',
    noteLanguage: '摘要语言',
    noteLanguageNone: '跟随转录',
    autoNote: '转录成功后自动生成摘要',
    providerUsing: '将使用',
    providerMissing: '尚未配置转录供应商',
    providerMissingDetail: '请先在设置中配置转录供应商，再上传录音。',
    selectedFile: '已选择',
    uploading: '正在上传…',
    uploadError: '上传失败，请重试。',
    gotoSessions: '查看语音会话',
    progress: '已上传',
    pause: '暂停',
    resume: '继续',
    cancelUpload: '取消上传',
    uploadStart: '开始上传',
    cancel: '取消',
    cancelled: '已取消。',
    resumableFound: '检测到未完成的上传，可以继续。',
    resumeUpload: '继续上传',
    discardUpload: '放弃',
    recorderCta: '浏览器录音',
    recorderHint: '录下麦克风或系统正在播放的声音，边录边传，停止后自动转写成语音会话。',
    recorderRequesting: '正在等待授权…',
    recorderPaused: '已暂停',
    recorderFinishing: '正在上传剩余音频…',
    recorderStop: '停止并转写',
    recorderDiscard: '丢弃',
    recorderDiscardConfirm: '确定丢弃这段录音吗？已录制的内容将被删除。',
    recorderUnsupported: '当前环境不支持网页录音：需要 HTTPS 与支持 MediaRecorder 的现代浏览器。',
    recorderFailed: '录音中断，本次录音未能完成。',
    recorderUploaded: '已上传',
    recorderAutoOptions: '处理选项：自动说话人分离、自动生成摘要；可在会话详情中调整。',
    micStart: '录麦克风',
    micRecording: '正在录麦克风',
    micDenied: '麦克风权限被拒绝：请在浏览器地址栏允许麦克风后重试。',
    micNoDevice: '未检测到可用的麦克风设备。',
    micFilePrefix: '语音录音',
    systemStart: '录系统声音',
    loopbackRecording: '正在内录系统声音',
    loopbackNoAudio: '未捕获到音频：请在共享对话框勾选“同时共享音频”后重试。',
    loopbackDenied: '屏幕共享已取消。',
    loopbackFilePrefix: '系统内录',
  },
  sessions: {
    title: '语音会话',
    empty: '还没有语音会话。',
    selectHint: '从左侧选择一个语音会话。',
    searchPlaceholder: '搜索标题、转录或摘要',
    upload: '上传',
    record: '录音',
    filterAll: '全部',
    filterActive: '进行中',
    filterDone: '已完成',
    speakers: '说话人',
    createdAt: '创建时间',
    status: '状态',
    filter: '筛选',
    quickShare: '快速分享',
    statusLabels: {
      uploaded: '已上传',
      queued_transcription: '等待转录',
      transcribing: '转录中',
      transcription_failed: '转录失败',
      queued_note: '等待生成摘要',
      generating_note: '生成摘要中',
      note_failed: '摘要生成失败',
      completed: '已完成',
      cancelled: '已取消',
    },
    duration: '时长',
    size: '大小',
    recording: '录音',
    processingSettings: '处理设置',
    transcriptPending: '转录尚未开始。',
    open: '打开',
    editTitle: '编辑标题',
    saveTitle: '保存标题',
    titleRequired: '标题不能为空。',
    titleSaveFailed: '标题保存失败，请重试。',
    deleteSession: '删除会话',
    deleteConfirm: '将此语音会话移入回收站？30 天后会永久删除，现有分享链接将立即失效。',
    deleteFailed: '删除会话失败，请重试。',
    titleSaved: '标题已更新',
    tagsUpdated: '标签已更新',
    tagsUpdateFailed: '标签保存失败，请重试。',
    deleteTag: '删除标签 #{tag}',
    deleteTagConfirm: '所有会话都会失去这个标签。',
    deleteConfirmAction: '删除',
    tagDeleted: '标签已删除',
    tagDeleteFailed: '标签删除失败，请重试。',
    sessionDeleted: '会话已删除',
    sessionMoved: '会话已移动',
    move: '移动',
    moveTo: '移动到…',
    more: '更多',
    editTags: '编辑标签',
    tagPlaceholder: '标签名 / tag name',
    tagAdd: '添加',
    moveFailed: '移动会话失败，请重试。',
    moveToWorkspace: '移动到工作区',
    moveBack: '返回',
    movedToWorkspace: '已移动到「{name}」',
    quickExport: '快捷导出',
    exportText: '文本',
    copyToClipboard: '复制到剪贴板',
    copied: '已复制',
    copyFailed: '复制失败，请重试。',
    exportFailed: '导出失败，请确认该会话已有笔记。',
    share: '分享',
  },
  versions: {
    title: '历史版本',
    open: '历史',
    hint: '每次保存都会留一份快照，最多保留最近 20 份。',
    empty: '还没有历史版本。',
    current: '当前',
    preview: '版本预览',
    restore: '恢复为当前',
    restoring: '正在恢复…',
    restored: '已恢复为这个版本。',
    failed: '恢复失败，请重试。',
    close: '关闭',
    sources: {
      transcribed: '转写生成',
      generated: '模型生成',
      edited: '手动编辑',
      accepted: '采纳预览',
      restored: '恢复版本',
    },
  },
  docs: {
    title: 'API 参考',
  },
  ops: {
    health: '服务健康',
    usage: '用量',
    logs: '运行日志',
    queue: '处理队列',
    recordings: '录音数',
    users: '用户管理',
    registrationHint: '关闭公开注册仅影响新注册，不影响现有用户登录。',
    diagnostics: {
      title: '诊断',
      providerDebug: '供应商调试日志',
      hint: '打开后每次供应商调用都往容器日志写一行 JSON：地址、状态码、耗时，失败时附带已脱敏、截断的响应体片段。不落库、不在页面上显示；API 立即生效，worker 约 5 秒内跟进。',
      command: 'docker compose logs -f worker | grep provider_',
      on: '供应商调试日志已开启',
      off: '供应商调试日志已关闭',
      followingEnv: '当前未保存开关，跟随环境变量 VN_DEBUG_PROVIDER。',
      followEnv: '改回跟随环境变量',
    },
    enableRegistration: '开放公开注册',
    disableRegistration: '关闭公开注册',
    registrationIsEnabled: '公开注册已开启',
    registrationIsDisabled: '公开注册已关闭',
    createUser: '创建用户',
    displayName: '显示名',
    email: '邮箱',
    password: '初始密码',
    locale: '界面语言',
    userCreated: '用户及个人工作空间已创建，请安全地传递初始密码。',
    emailExists: '此邮箱已被使用。',
    systemAdmin: '系统管理员',
    disabled: '已停用',
    disableUser: '停用',
    enableUser: '启用',
    cannotDisable: '无法停用此用户：请检查系统管理员状态。',
    description: '管理实例中的用户与注册方式，不授予访问其他用户个人工作空间的权限。',
    registrationTitle: '公开注册',
    registrationOpenHint: '任何可访问此实例的人都可以注册，并获得独立的个人工作空间。',
    registrationClosedHint: '仅系统管理员可以创建新用户。现有用户仍可正常登录。',
    createHint: '自动创建独立的个人工作空间，不会授予系统管理员权限。',
    passwordHint: '至少 10 个字符。请通过安全渠道将初始密码交给该用户。',
    creating: '正在创建…',
    saving: '正在保存…',
    userList: '用户列表',
    searchUsers: '搜索姓名或邮箱',
    filterStatus: '用户状态',
    allUsers: '全部状态',
    active: '正常',
    noUsers: '没有匹配的用户。',
    clearFilters: '清除筛选',
    disableTitle: '停用此用户？',
    disableHint: '将立即结束该用户的登录会话并阻止再次登录。个人工作空间和内容会保留，之后可重新启用。',
    cancel: '取消',
    userDisabled: '用户已停用，登录会话已结束。',
    userEnabled: '用户已启用，可以重新登录。',
    resetPassword: '重置密码',
    resetTitle: '重置该用户的密码？',
    resetHint: '将随机生成一个新密码，并立即撤销该用户的所有登录会话。新密码只会显示一次，请通过安全渠道转交。',
    resetConfirm: '生成新密码',
    resetting: '生成中…',
    resetDone: '密码已重置',
    resetPasswordLabel: '新密码',
    resetCopy: '复制',
    resetCopied: '已复制',
    resetOnce: '此密码只显示一次，关闭后无法再次查看。',
    resetSessions: '该用户的所有登录会话已被撤销。',
    resetClose: '关闭',
    mfaEnabled: '已启用两步验证',
    resetMfa: '重置 MFA',
    resetMfaTitle: '重置该用户的两步验证？',
    resetMfaHint: '将关闭该用户的两步验证并撤销所有登录会话，用户可重新登录后再绑定新的身份验证器。',
    resetMfaConfirm: '重置 MFA',
    resettingMfa: '重置中…',
    mfaResetDone: '两步验证已重置，该用户的登录会话已退出。',
    system: '系统状态',
    google: {
      title: 'Google 登录',
      hint: '允许用户使用 Google 账号登录。已验证邮箱与现有账号一致时自动绑定；没有匹配账号时仅在公开注册开启时创建新用户与个人工作空间。',
      clientId: 'Client ID',
      clientSecret: 'Client Secret',
      secretSaved: '已保存（留空则不修改）',
      secretEmpty: '尚未设置',
      enabled: '启用 Google 登录',
      save: '保存',
      saving: '正在保存…',
      saved: '已保存，登录页已更新。',
      clear: '清除此处配置',
      cleared: '已清除，恢复到环境变量默认值。',
      redirectUri: '授权重定向 URI（填入 Google 控制台）',
      copy: '复制',
      copied: '已复制',
      sourceEnvironment: '当前生效的凭证来自环境变量。',
      sourceDatabase: '当前生效的凭证已保存在此实例中。',
      sourceNone: '尚未配置凭证，登录页不会显示 Google 登录。',
      envHint:
        '环境变量 VN_GOOGLE_CLIENT_ID / VN_GOOGLE_CLIENT_SECRET 提供默认值；此处保存的值会覆盖它们。清除后回落到环境变量。',
      writeOnlyHint: 'Client Secret 保存后不会再显示，只能替换或清除。',
    },
  },
  logs: {
    title: '运行日志',
    hint: '接口请求与处理失败记录：只有路径、状态码、错误码和耗时，不含请求体、凭据或内容。保留 7 天（VN_REQUEST_LOG_RETENTION_DAYS 可调）。',
    source: '日志类型',
    requests: '请求日志',
    failures: '失败日志',
    time: '时间',
    level: '级别',
    request: '请求',
    status: '状态',
    duration: '耗时',
    actor: '用户',
    workspace: '工作空间',
    stage: '阶段',
    provider: '供应商',
    error: '错误',
    session: '会话',
    anonymous: '未登录',
    instanceScope: '实例',
    searchPlaceholder: '搜索路径、request id、用户或消息',
    pathPlaceholder: '路径前缀，如 /api/sessions',
    path: '路径',
    method: '方法',
    from: '起',
    to: '止',
    clearFilters: '清除筛选',
    allLevels: '全部级别',
    allStatuses: '全部状态',
    allMethods: '全部方法',
    allStages: '全部阶段',
    allProviders: '全部供应商',
    allErrors: '全部错误',
    allWorkspaces: '全部工作空间',
    emptyRequests: '没有匹配的请求日志。',
    emptyFailures: '没有匹配的失败记录。',
    pageInfo: '第 {page}/{pages} 页 · 共 {total} 条',
    pageSize: '每页',
    prev: '上一页',
    next: '下一页',
    stages: { transcription: '转写', summary: '摘要' },
  },
  audit: {
    title: '操作审计',
    hint: '记录谁在哪个工作空间改动了什么（仅 ID 与安全摘要，不含转录或摘要正文）。',
    time: '时间',
    action: '操作',
    actor: '操作人',
    workspace: '工作空间',
    summary: '摘要',
    resource: '对象',
    searchPlaceholder: '搜索用户、工作空间、摘要或对象 ID',
    allActions: '全部操作',
    clearFilters: '清除筛选',
    empty: '没有匹配的审计记录。',
    instanceScope: '实例',
    unknownActor: '系统',
    pageInfo: '第 {page}/{pages} 页 · 共 {total} 条',
    pageSize: '每页',
    prev: '上一页',
    next: '下一页',
    actions: {
      'voice_session.create': '创建会话',
      'voice_session.rename': '重命名会话',
      'voice_session.retranscribe': '重新转写',
      'voice_session.note_generate': '生成摘要',
      'voice_session.mind_map_generate': '生成思维导图',
      'voice_session.image_summary_generate': '生成图片总结',
      'voice_session.stage_retry': '重试阶段',
      'voice_session.stage_cancel': '取消阶段',
      'voice_session.move_in': '移入工作空间',
      'voice_session.move_out': '移出工作空间',
      'session.delete': '删除会话',
      'session.restore': '恢复会话',
      'note.edit': '编辑摘要',
      'transcript.edit': '编辑转写',
      'transcript.speaker.rename': '重命名说话人',
      'transcript.merge': '合并转录片段',
      'provider_config.save': '保存供应商配置',
      'provider_config.delete': '删除供应商配置',
      'tag.create': '新建标签',
      'tag.update': '重命名标签',
      'tag.delete': '删除标签',
      'workspace.create': '创建工作空间',
      'workspace.rename': '重命名工作空间',
      'workspace.hotwords': '更新术语与热词',
      'workspace.ask_settings': '更新问答检索方式',
      'workspace.ask_reindex': '重建问答索引',
      'workspace.retention_policy': '更新保留策略',
      'workspace.member.add': '添加成员',
      'workspace.member.remove': '移除成员',
      'workspace.member.role_change': '变更成员角色',
      'share.create': '创建分享',
      'share.revoke': '撤销分享',
      'user.create': '创建用户',
      'user.register': '注册用户',
      'user.password_reset': '重置用户密码',
      'user.password_change': '修改密码',
      'user.mfa_enable': '启用两步验证',
      'user.mfa_disable': '关闭两步验证',
      'user.mfa_reset': '重置用户 MFA',
      'api_token.create': '创建 API Token',
      'api_token.rotate': '轮换 API Token',
      'api_token.revoke': '撤销 API Token',
      'instance.registration_policy': '更新注册策略',
    },
  },
  quickCreate: {
    uploadTitle: '上传录音',
    uploadHint: '选择文件或拖拽到此处，上传后自动开始转写。',
    recordTitle: '浏览器录音',
    recordHint: '录麦克风或系统声音，边说边上传；结束后自动转写。',
    close: '关闭',
  },
  notifications: {
    title: '通知',
    empty: '暂无未读通知。',
    markRead: '标为已读',
    dismiss: '忽略',
    dismissAll: '全部忽略',
  },
  hotwords: {
    title: '术语与热词',
    hint: '每行一个术语（产品名、人名、专有名词、易错词）。保存后用于之后的转写（OpenAI 兼容），转写完成后还会用摘要模型按术语纠正识别错误，并用于摘要生成与重新生成；已转写的会话需要重新转写才会用上新词。',
    placeholder: '例如：\nVoiceNotes\n张伟\n间位麻醉',
    save: '保存',
    saving: '保存中…',
    saved: '已保存，后续转写将使用这些热词。',
    readOnlyHint: '仅工作区管理员/所有者可修改。',
  },
  mindmap: {
    title: '思维导图',
    empty: '摘要完成后将基于转录自动生成思维导图。',
    stale: '转录已更新，重新生成摘要即可刷新思维导图。',
    generate: '生成思维导图',
    regenerate: '重新生成',
    generating: '生成中…',
    generateFailed: '生成失败，请重试。',
    exportMd: '导出 Markdown 大纲',
    exportMermaid: '导出 Mermaid',
    exportPng: '导出图片',
    includeTimes: '包含时间',
    includeTimesHint: '在导图与三种导出中显示每个节点的时间锚点；关闭后只保留大纲文字。',
    exportFailed: '导出失败，请重试。',
    collapseAll: '全部折叠',
    widen: '放大到整页',
    widenExit: '退出整页',
    fullscreen: '全屏',
    fullscreenExit: '退出全屏',
    expandAll: '全部展开',
    zoomIn: '放大',
    zoomOut: '缩小',
    zoomReset: '重置视图',
    hint: '点击节点可折叠或展开分支；点击时间标记跳转到录音中的位置。',
    jumpTo: '跳转到录音 {time}',
  },
  imgsummary: {
    title: '图片总结',
    empty: '摘要完成后将基于转录自动生成图片总结。',
    stale: '转录已更新，重新生成摘要即可刷新图片总结。',
    generate: '生成图片总结',
    regenerate: '重新生成',
    generating: '生成中…',
    generateFailed: '生成失败，请重试。',
    exportPng: '保存图片',
    exportFailed: '保存失败，请重试。',
    busy: '摘要正在生成，等这次生成结束后再试。',
    noTranscript: '这段会话还没有转录稿，无法生成图片总结。',
    noPoster: '模型这次没有返回海报内容，请重新生成。',
  },
  ask: {
    tab: '问答',
    title: 'AI 问答',
    sessionTitle: '问这段录音',
    sessionHint: '回答只依据当前会话的转录稿和摘要，并标注来源。',
    workspaceTitle: '问整个工作区',
    workspaceHint: '把工作区里的转录稿和摘要当作知识库，回答会标注来源会话。',
    placeholder: '输入问题，例如：这次会议决定了什么？',
    send: '提问',
    stop: '停止',
    thinking: '思考中…',
    retrieving: '正在检索相关内容…',
    indexing: '首次使用，正在建立知识库索引…',
    sources: '引用来源',
    sourceTranscript: '转录',
    sourceNote: '摘要',
    emptySession: '还没有转录稿或摘要，完成转写后再来提问。',
    emptyWorkspace: '工作区里还没有可检索的转录稿。',
    error: '问答失败',
    notConfigured: '尚未配置可用的摘要供应商，无法生成回答。',
    suggestionsSession: ['这次会议的关键决定是什么？', '有哪些待办事项和负责人？', '用三句话总结这段录音。'],
    suggestionsWorkspace: ['最近讨论了哪些主题？', '哪些会话提到了预算？', '汇总近期的决定和待办。'],
    disclaimer: '回答由 AI 生成，请核对引用来源。',
    exportChat: '导出对话',
    exporting: '导出中…',
    exportFailed: '导出失败，请重试。',
    uncitedSources: '未被引用的检索片段（{count}）',
    showUncitedSources: '显示其余 {count} 条（可跳转录音）',
    hideUncitedSources: '收起其余片段',
    playMoment: '播放这段录音',
  },
  settings: {
    title: '设置',
    account: '用户信息',
    appearance: '外观',
    admin: '系统管理',
    workspace: '工作空间',
    tabAccount: '账号',
    tabWorkspace: '工作区',
    changePasswordTitle: '修改密码',
    changePasswordHint: '修改后当前设备保持登录，其他设备上的登录会话会立即失效。',
    confirmPassword: '确认新密码',
    passwordMismatch: '两次输入的新密码不一致。',
    currentPasswordWrong: '当前密码不正确。',
    passwordChanged: '密码已修改。',
    passwordChangedHint: '其他设备上的登录会话已退出。',
    changePassword: '保存新密码',
    changingPassword: '保存中…',
    mfa: {
      title: '两步验证（MFA）',
      description: '使用身份验证器应用为密码登录增加一次性验证码。启用后登录还需要输入验证码或恢复码。',
      statusEnabled: '已启用',
      statusDisabled: '未启用',
      recoveryRemaining: '剩余 {count} 个一次性恢复码',
      enable: '启用两步验证',
      setupHint: '用身份验证器应用扫描二维码，或手动输入密钥，然后输入生成的 6 位验证码完成启用。',
      scanHint: '身份验证器二维码',
      manualKey: '手动密钥',
      codeLabel: '6 位验证码',
      codeHint: '输入身份验证器中当前显示的 6 位数字。',
      confirm: '确认启用',
      confirming: '正在确认…',
      cancel: '取消',
      recoveryTitle: '保存恢复码',
      recoveryHint: '以下恢复码只显示一次。每个恢复码可在忘记验证器时使用一次，请立即妥善保存。',
      copyCodes: '复制恢复码',
      copied: '已复制',
      disableTitle: '关闭两步验证',
      disableHint: '需要验证当前密码并输入验证码或一个恢复码。关闭后其他设备上的登录会话会退出。',
      password: '当前密码',
      disable: '关闭两步验证',
      disabling: '正在关闭…',
      noPassword: '此账号没有密码登录方式，无法启用两步验证。',
      successEnabled: '两步验证已启用。',
      successDisabled: '两步验证已关闭。',
    },
    apiTokens: {
      title: 'API Token',
      description:
        '为脚本、命令行或其他外部程序创建专属凭据。每个 Token 只代表你自己的账号权限，可以随时轮换或撤销；密钥只在创建和轮换时显示一次。',
      name: '名称',
      namePlaceholder: '例如：备份脚本、监控看板',
      scope: '权限',
      scopeRead: '只读',
      scopeFull: '完全访问',
      scopeReadHint: '只能查询和下载（GET 请求），不能修改任何数据。',
      scopeFullHint: '等同于你本人登录后的权限，可以按你的角色读写数据。',
      expiry: '有效期',
      expiryHint: '留空表示永不过期；到期后 Token 自动失效。',
      create: '创建 Token',
      creating: '创建中…',
      listEmpty: '还没有 API Token。',
      created: '创建于',
      lastUsed: '最近使用',
      neverUsed: '从未使用',
      expires: '有效期至',
      neverExpires: '永不过期',
      rotate: '轮换',
      rotating: '轮换中…',
      revoke: '撤销',
      revoking: '撤销中…',
      confirmRevoke: '撤销后使用该 Token 的脚本会立即失效。',
      confirmCancel: '取消',
      secretHint: '请立即复制保存：这串密钥只显示这一次，关闭后无法再次查看。',
      hideSecret: '已经保存，关闭',
      copy: '复制',
      copied: '已复制',
      usage: '调用方式：在请求头加入 Authorization: Bearer <密钥>；用 x-workspace-id 指定工作空间（默认使用个人工作空间）。',
      actionFailed: '操作失败，请重试。',
      nameRequired: '请先给 Token 起个名字。',
    },
    ask: {
      title: 'AI 问答知识库',
      description: '工作区问答可以查询整个工作区的内容。关键词检索开箱即用；向量检索语义召回更好，但需要 pgvector 数据库和嵌入供应商，并占用额外存储。',
      mode: '检索方式',
      keyword: '关键词检索（默认）',
      keywordHint: '使用现有搜索投影，无需额外配置或存储。',
      vector: '向量检索',
      vectorHint: '需要 pgvector 数据库和嵌入供应商；首次提问会建立索引。',
      save: '保存',
      saving: '保存中…',
      saved: '已保存。',
      reindex: '重建索引',
      reindexing: '重建中…',
      reindexed: '索引已清除，下次提问会重新建立。',
      embeddingMissing: '尚未配置嵌入供应商，向量检索会失败。',
      adminOnly: '只有工作区所有者或管理员可以修改。',
    },
  },
  providers: {
    title: '处理供应商',
    description: '分别为转录与摘要选择默认供应商。凭证加密保存，且不会再次显示。',
    transcription: '转录（Transcription）',
    transcriptionFallback: '转录备用（Fallback）',
    summaryFallback: '摘要生成备用（Fallback）',
    fallbackHint: '主供应商重试后仍失败时自动改用备用供应商；未配置则直接失败。',
    summary: '摘要生成（Summary）',
    embedding: '嵌入（Embeddings）',
    provider: '供应商',
    model: '模型',
    baseUrl: '服务地址',
    credential: 'API 密钥',
    credentialHint: '留空表示保留已保存的密钥；输入空值即清除。',
    validate: '验证',
    validateHint:
      '摘要会真实调用一次模型（最多 1 token），因此能同时验证服务地址、模型和密钥；转录与嵌入只校验模型列表。',
    save: '保存',
    clear: '清除配置',
    saving: '保存中…',
    validating: '验证中…',
    savedOk: '已保存。',
    validatedOk: '验证通过。',
    clearedOk: '已清除。',
    stored: '已配置',
    notConfigured: '未配置',
  },
  transcriptEdit: {
    edit: '编辑',
    save: '保存',
    cancel: '取消',
    merge: '合并',
    renameSpeaker: '重命名说话人',
    staleNote: '摘要可能已过期：转录内容在生成后被修改过。',
    regenerateNote: '基于最新转录重新生成摘要',
    regenerateNoteHint: '重新生成不会自动覆盖当前摘要。',
    conflict: '转录已被其他修改更新，请重新加载。',
  },
  note: {
    title: '摘要',
    empty: '还没有摘要。',
    generatedFrom: '生成自转录版本',
    edit: '编辑',
    save: '保存',
    saving: '保存中…',
    saved: '已保存。',
    conflict: '摘要已在其他地方修改，请重新加载。',
    reload: '重新加载',
    generate: '生成摘要',
    generating: '正在生成摘要…',
    generateHint: '需要先完成转录。',
    noteLanguage: '摘要语言',
  },
  notePreview: {
    regenerate: '重新生成摘要',
    generating: '正在生成预览…',
    title: '摘要预览（不会自动覆盖当前摘要）',
    sourceRevision: '基于转录版本',
    accept: '接受并替换当前摘要',
    reject: '放弃预览',
    acceptStale: '确认仍然接受',
    confirmStale: '转录在预览生成后再次修改；请确认是否仍要接受。',
    stale: '转录版本已变化。确认后仍可接受此预览。',
    alreadyRunning: '摘要预览正在生成，请稍后查看。',
  },
  player: {
    title: '录音播放',
    play: '播放',
    pause: '暂停',
    back10: '后退 10 秒',
    forward10: '前进 10 秒',
    speed: '播放速度',
    jumpTo: '跳转到',
    filterSpeakers: '按说话人筛选',
    renameSpeakerHint: '双击重命名',
    recordingMissing: '录音文件缺失，无法播放。请联系管理员恢复媒体存储或运行 media:repair。',
    onlySelected: '只看所选',
    clearSpeakerFilter: '清除筛选',
    searchTranscript: '搜索转写稿',
    searchNoMatch: '无匹配',
    prevMatch: '上一个匹配',
    nextMatch: '下一个匹配',
    seekSlider: '播放位置',
  },
  export: {
    title: '导出',
    hint: '导出内容始终基于当前已保存的版本。',
    choose: '选择导出内容与格式',
    format: '导出格式',
    content: '导出内容',
    note: '摘要',
    transcript: '转写',
    both: '摘要和转写',
    markdown: 'Markdown',
    plainText: '纯文本',
    pdf: 'PDF',
    word: 'Word',
    html: 'HTML 网页',
    json: 'JSON 完整数据',
    srt: 'SRT 字幕',
    timestamps: '在转写内容中包含时间戳',
    download: '导出下载',
  },
  share: {
    title: '分享摘要与转录稿',
    hint: '通过只读链接分享摘要（如有）和转录稿，可设置密码和有效期。链接仅在创建时显示，请妥善保存。',
    includeTranscript: '包含转写内容',
    includeAudio: '允许访问原始录音',
    password: '访问密码（可选）',
    passwordHint: '至少 6 个字符',
    expiresAt: '有效期（可选）',
    create: '创建分享链接',
    creating: '正在创建…',
    copy: '复制链接',
    copied: '已复制链接',
    revoke: '撤销',
    revoked: '已撤销',
    expired: '已过期',
    active: '有效',
    accessCount: '访问次数',
    noShares: '尚未创建分享链接。',
    linkReady: '分享链接已创建：',
    createFailed: '创建分享链接失败，请重试。',
    cancel: '取消',
    delete: '删除',
    deleteFailed: '删除失败，请重试。',
    passwordProtected: '需要密码访问',
    existingShares: '已创建的分享链接',
    linkColumn: '分享链接',
    showLink: '显示链接',
    hideLink: '收起链接',
    createdColumn: '创建时间',
    expiresColumn: '有效期',
    audioColumn: '包含音频',
    actionsColumn: '操作',
    neverExpires: '永不过期',
    pageInfo: '第 {page}/{pages} 页 · 共 {total} 条',
    pageSizeLabel: '每页',
    prev: '上一页',
    next: '下一页',
    publicTitle: '分享内容',
    unlock: '查看内容',
    passwordRequired: '此分享受密码保护。',
    wrongPassword: '密码不正确，请重试。',
    unavailable: '此分享链接无效、已过期或已撤销。',
    speaker: '说话人',
    time: '时间',
    downloadPdf: '下载 PDF',
    downloadWord: '下载 Word',
    downloadSrt: '下载 SRT 字幕',
    exportFailed: '导出失败，请重试。',
    downloadText: '下载纯文本',
    downloadMarkdown: '下载 Markdown',
    readOnly: '只读分享',
    publicHint: '阅读分享的内容，按需查看完整转录稿。',
    noteTitle: '摘要',
    transcriptTitle: '转录稿',
    contents: '分享内容导航',
    loading: '正在加载分享内容…',
    unavailableTitle: '分享暂不可用',
    loadFailedTitle: '暂时无法加载',
    loadFailed: '连接出现问题，请重试。',
    rateLimited: '访问过于频繁，请稍后重试。',
    contactOwner: '请联系分享者获取新的链接。',
    retry: '重新加载',
    accessPassword: '访问密码',
    passwordHelp: '请输入分享者提供的密码以查看内容。',
    unlocking: '正在验证…',
    emptyTitle: '暂无分享内容',
    emptyContent: '此分享尚无可展示的摘要或转录稿，请联系分享者。',
    emptyNote: '摘要暂无正文。',
    emptyTranscript: '转录稿暂无片段。',
    noteTable: '摘要表格',
    completedItem: '已完成的待办事项',
    openItem: '未完成的待办事项',
    language: '转录语言',
    showTimestamps: '显示时间戳',
    exportFormat: '转录稿下载格式',
    downloading: '正在准备…',
    downloadTranscript: '下载转录稿',
    privacyHint: '此页面仅供阅读，不提供原始录音。',
    privacyHintAudio: '此页面仅供阅读；按分享者的设置，此页可播放原始录音。',
  },
  processing: {
    stageFailed: '处理失败',
    retry: '重试此阶段',
    cancel: '取消处理',
    cancelNote: '第三方调用可能无法立即停止，且费用可能已经产生。',
    cancelling: '已请求取消，正在等待外部调用返回。',
    cancelled: '已取消。',
    effectiveProvider: '重试将使用',
    providerUsed: '使用的供应商',
    detectedLanguage: '检测语言',
    transcribing: '正在转录，稍后刷新查看结果。',
    configuredProvider: '当前转录配置',
    providerNotConfigured: '尚未配置转录供应商。',
    transcriptionDuration: '转写耗时',
    retranscribe: '调整设置并重新转写',
    retranscribeHint: '重新转写可能产生供应商费用；成功后新结果将替换当前转写，原摘要不会自动更新。',
    retranscribing: '正在提交…',
    retranscribeQueued: '已加入重新转写队列。',
    noteDuration: '摘要生成耗时',
  },
  logout: '退出登录',
};

const en: Dict = {
  appName: 'Voice Notes',
  tagline: 'Turn spoken recordings into searchable, editable, shareable text',
  nav: { home: 'Home', sessions: 'Voice Sessions', ask: 'Ask AI', settings: 'Settings' },
  shell: {
    collapse: 'Collapse sidebar',
    expand: 'Expand sidebar',
    changelog: 'Changelog',
    currentVersion: 'Current version',
    build: 'build',
    noChanges: 'No changelog entries yet.',
    copyCommit: 'Copy commit hash',
    commitCopied: 'Commit hash copied',
    copyFailed: 'Could not copy — select the hash manually',
  },
  updates: {
    available: 'New version available',
    body: 'The interface has been updated. Refresh to get the latest version.',
    action: 'Refresh now',
    dismiss: 'Later',
  },
  a11y: { skipToContent: 'Skip to main content' },
  theme: {
    label: 'Theme',
    light: 'Light',
    dark: 'Dark',
    system: 'System',
    switchToLight: 'Switch to light',
    switchToDark: 'Switch to dark',
  },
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
    createAccount: 'Register User',
    google: 'Sign in with Google',
    divider: 'or',
    mfaTitle: 'Two-factor verification',
    mfaHint: 'Enter the 6-digit code from your authenticator app or use a recovery code.',
    mfaCode: 'Verification or recovery code',
    mfaSubmit: 'Verify and sign in',
    mfaSubmitting: 'Verifying…',
    mfaBack: 'Back',
  },
  register: {
    title: 'Register User',
    description: 'Each User receives an isolated Personal Workspace.',
    displayName: 'Display name',
    email: 'Email',
    password: 'Password',
    passwordHint: 'At least 10 characters',
    submit: 'Register',
    submitting: 'Registering…',
    backToLogin: 'Back to sign in',
    closed: 'Public registration is closed. Ask a System Administrator to create a User, or return to sign in.',
    showPassword: 'Show password',
    hidePassword: 'Hide password',
    privacyHint: 'Other Users in this Instance do not automatically get access to your Workspace.',
  },
  identity: {
    personalWorkspace: 'Personal Workspace',
    isolationHint: 'Voice Sessions, Notes and Tags here belong to your Personal Workspace and are not shared with other Users.',
    providerHint: 'Transcription and Notes use Instance provider defaults. Contact a System Administrator to change provider configuration.',
  },
  workspaces: {
    switcherLabel: 'Workspaces',
    personalBadge: 'Personal',
    teamBadge: 'Team',
    memberCount: '{n} members',
    createTitle: 'New workspace',
    createNamePlaceholder: 'e.g. Product Team',
    createSubmit: 'Create',
    creating: 'Creating…',
    createFailed: 'Could not create the workspace. Please try again.',
    membersTitle: 'Members',
    membersAddHint: 'Add a user who is already registered on this instance.',
    searchLabel: 'Member search',
    searchPlaceholder: 'Search registered users by email or name…',
    searchNoResults: 'No matching registered users',
    searching: 'Searching…',
    searchFailed: 'Search failed. Please try again.',
    memberBadge: 'Already a member',
    disabledBadge: 'Disabled',
    clearSelected: 'Clear selected user',
    emailLabel: 'Email',
    roleLabel: 'Role',
    roleOwner: 'Owner',
    roleAdmin: 'Admin',
    roleMember: 'Member',
    addSubmit: 'Add',
    adding: 'Adding…',
    youBadge: 'You',
    makeOwner: 'Transfer ownership',
    makeOwnerConfirm: 'Transfer ownership of this workspace to this member? You will become an admin.',
    removeMember: 'Remove',
    removeConfirm: 'Remove this member from the workspace?',
    leaveWorkspace: 'Leave workspace',
    leaveConfirm: 'You will lose access to everything in this workspace. Leave?',
    rename: 'Rename',
    renameSave: 'Save',
    personalHint: 'A personal workspace is for you alone; create a team workspace to collaborate with others.',
    actionFailed: 'The action failed. Please try again.',
    memberAdded: 'Member added.',
    memberRemoved: 'Member removed.',
    roleChanged: 'Role updated.',
    ownershipTransferred: 'Ownership transferred.',
  },
  errors: {
    invalid_credentials: 'Email or password is incorrect.',
    invalid_mfa_code: 'That verification code or recovery code is not valid.',
    mfa_challenge_invalid: 'The verification session expired. Sign in again.',
    validation_error: 'Some input is invalid. Please check and try again.',
    rate_limited: 'Too many attempts. Try again later.',
    network: 'Network error. Please try again.',
    fallback: 'Something went wrong. Please try again.',
    google_not_configured: 'Google sign-in is not configured.',
    google_state_invalid: 'That Google sign-in attempt expired. Please try again.',
    google_exchange_failed: 'Google sign-in did not complete. Please try again.',
    google_email_unverified: 'That Google email address is not verified.',
    google_registration_disabled: 'No account uses that Google email, and public registration is closed.',
    google_account_disabled: 'This account is disabled. Contact the System Administrator.',
  },
  home: {
    title: 'Home',
    uploadCta: 'Upload recording',
    uploaded: 'Upload complete — transcription is running.',
    uploadHint: 'Supports MP3, M4A, WAV, OGG, FLAC, MP4, MOV, and WebM.',
    selectAll: 'Select all',
    selectRow: 'Select "{title}"',
    selectedN: '{n} selected',
    deleteSelected: 'Delete selected',
    viewAll: 'View all {n}',
    vsLastMonth: 'vs last month',
    recorderSub: 'Mic or system capture · live upload · transcribe as you go',
    dropTitle: 'Drag & drop audio / video here, or click to select',
    recent: 'Recent voice sessions',
    noMatchForFilter: 'No sessions match the current filter.',
    empty: 'No voice sessions yet.',
    kpiSessions: 'Sessions this month',
    kpiSessionsHint: 'last 30 days',
    kpiDuration: 'Duration this month',
    kpiDurationHint: 'total, last 30 days',
    kpiHours: 'h',
    kpiShares: 'Active shares',
    kpiSharesHint: 'not revoked, not expired',
    railLive: 'In progress',
    railTasks: '{count} tasks',
    railLiveEmpty: 'Queue is idle',
    railShares: 'Recent shares',
    shareViews: '{views} views',
    shareExpiresIn: 'expires in {expires} days',
    fileLabel: 'Choose file',
    fileHint: 'Up to 6 hours and 2 GB.',
    optionsTitle: 'Processing options',
    transcriptLanguage: 'Transcript language',
    languageAuto: 'Auto-detect',
    speakerMode: 'Speaker separation',
    speakerAuto: 'Auto',
    speakerOn: 'On',
    speakerOff: 'Off',
    expectedSpeakers: 'Expected speakers (optional)',
    expectedSpeakersHint: 'A hint for providers that support it.',
    noteLanguage: 'Note language',
    noteLanguageNone: 'Follow transcript',
    autoNote: 'Generate note automatically after transcription',
    providerUsing: 'Will use',
    providerMissing: 'No transcription provider configured',
    providerMissingDetail: 'Configure a transcription provider in Settings before uploading.',
    selectedFile: 'Selected',
    uploading: 'Uploading…',
    uploadError: 'Upload failed. Please try again.',
    gotoSessions: 'View voice sessions',
    progress: 'Uploaded',
    pause: 'Pause',
    resume: 'Resume',
    cancelUpload: 'Cancel upload',
    uploadStart: 'Start upload',
    cancel: 'Cancel',
    cancelled: 'Cancelled.',
    resumableFound: 'An unfinished upload can be resumed.',
    resumeUpload: 'Resume upload',
    discardUpload: 'Discard',
    recorderCta: 'Browser recording',
    recorderHint: 'Record your microphone or what your system is playing; chunks stream while recording and transcription starts on stop.',
    recorderRequesting: 'Waiting for permission…',
    recorderPaused: 'Paused',
    recorderFinishing: 'Uploading the remaining audio…',
    recorderStop: 'Stop and transcribe',
    recorderDiscard: 'Discard',
    recorderDiscardConfirm: 'Discard this recording? Everything captured so far will be deleted.',
    recorderUnsupported: 'In-browser recording is unavailable here: it needs a secure context and a modern browser with MediaRecorder support.',
    recorderFailed: 'The recording failed and could not be completed.',
    recorderUploaded: 'Uploaded',
    recorderAutoOptions: 'Processing: automatic speaker separation and an auto-generated note; adjust later on the session page.',
    micStart: 'Record microphone',
    micRecording: 'Recording microphone',
    micDenied: 'Microphone access was denied: allow the microphone for this site and try again.',
    micNoDevice: 'No usable microphone was found.',
    micFilePrefix: 'Voice recording',
    systemStart: 'Record system audio',
    loopbackRecording: 'Recording system audio',
    loopbackNoAudio: 'No audio was shared: tick "Also share audio" in the picker and try again.',
    loopbackDenied: 'Screen sharing was cancelled.',
    loopbackFilePrefix: 'System loopback',
  },
  sessions: {
    title: 'Voice Sessions',
    empty: 'No voice sessions yet.',
    selectHint: 'Select a voice session from the list.',
    searchPlaceholder: 'Search title, transcript, or note',
    upload: 'Upload',
    record: 'Record',
    filterAll: 'All',
    filterActive: 'In progress',
    filterDone: 'Completed',
    speakers: 'Speakers',
    createdAt: 'Created',
    status: 'Status',
    filter: 'Filter',
    quickShare: 'Quick share',
    statusLabels: {
      uploaded: 'Uploaded',
      queued_transcription: 'Waiting for transcription',
      transcribing: 'Transcribing',
      transcription_failed: 'Transcription failed',
      queued_note: 'Waiting for note',
      generating_note: 'Generating note',
      note_failed: 'Note generation failed',
      completed: 'Completed',
      cancelled: 'Cancelled',
    },
    duration: 'Duration',
    size: 'Size',
    recording: 'Recording',
    processingSettings: 'Processing settings',
    transcriptPending: 'Transcription has not started yet.',
    open: 'Open',
    editTitle: 'Edit title',
    saveTitle: 'Save title',
    titleRequired: 'Title cannot be empty.',
    titleSaveFailed: 'Could not save the title. Please try again.',
    deleteSession: 'Delete session',
    deleteConfirm: 'Move this voice session to the recycle bin? It will be permanently deleted after 30 days, and existing share links will stop working immediately.',
    deleteFailed: 'Could not delete the session. Please try again.',
    titleSaved: 'Title updated',
    tagsUpdated: 'Tags updated',
    tagsUpdateFailed: 'Could not save tags. Please try again.',
    deleteTag: 'Delete tag #{tag}',
    deleteTagConfirm: 'Every session using it loses the tag.',
    deleteConfirmAction: 'Delete',
    tagDeleted: 'Tag deleted',
    tagDeleteFailed: 'Could not delete the tag. Please try again.',
    sessionDeleted: 'Session deleted',
    sessionMoved: 'Session moved',
    move: 'Move',
    moveTo: 'Move to…',
    more: 'More',
    editTags: 'Edit tags',
    tagPlaceholder: 'Tag name',
    tagAdd: 'Add',
    moveFailed: 'Could not move the session. Please try again.',
    moveToWorkspace: 'Move to workspace',
    moveBack: 'Back',
    movedToWorkspace: 'Moved to "{name}"',
    quickExport: 'Quick export',
    exportText: 'Text',
    copyToClipboard: 'Copy to clipboard',
    copied: 'Copied',
    copyFailed: 'Could not copy. Try again.',
    exportFailed: 'Export failed. Check that this session has a saved note.',
    share: 'Share',
  },
  versions: {
    title: 'Version history',
    open: 'History',
    hint: 'Every save keeps a snapshot; the newest 20 stay available.',
    empty: 'No earlier versions yet.',
    current: 'Current',
    preview: 'Version preview',
    restore: 'Restore this version',
    restoring: 'Restoring…',
    restored: 'Restored this version.',
    failed: 'Could not restore. Please try again.',
    close: 'Close',
    sources: {
      transcribed: 'Transcribed',
      generated: 'Generated',
      edited: 'Edited',
      accepted: 'Preview accepted',
      restored: 'Restored',
    },
  },
  docs: {
    title: 'API reference',
  },
  ops: {
    health: 'Service health',
    usage: 'Usage',
    logs: 'Logs',
    queue: 'Processing queue',
    recordings: 'Recordings',
    users: 'Users',
    registrationHint: 'Turning registration off only affects new registrations. Existing Users can still sign in.',
    diagnostics: {
      title: 'Diagnostics',
      providerDebug: 'Provider diagnostics',
      hint: 'While on, every provider call writes one JSON line to the container log: endpoint, status, elapsed time, and — for a failure — a redacted, truncated excerpt of the provider response body. Nothing is stored or shown in the UI; the API follows at once and the worker within about 5 seconds.',
      command: 'docker compose logs -f worker | grep provider_',
      on: 'Provider diagnostics enabled',
      off: 'Provider diagnostics disabled',
      followingEnv: 'No switch is saved, so VN_DEBUG_PROVIDER decides.',
      followEnv: 'Follow the environment again',
    },
    enableRegistration: 'Enable public registration',
    disableRegistration: 'Disable public registration',
    registrationIsEnabled: 'Public registration is enabled',
    registrationIsDisabled: 'Public registration is disabled',
    createUser: 'Create User',
    displayName: 'Display name',
    email: 'Email',
    password: 'Initial password',
    locale: 'Interface language',
    userCreated: 'User and Personal Workspace created. Share the initial password securely.',
    emailExists: 'This email is already in use.',
    systemAdmin: 'System Administrator',
    disabled: 'Disabled',
    disableUser: 'Disable',
    enableUser: 'Enable',
    cannotDisable: 'Cannot disable this User. Check System Administrator status.',
    description: 'Manage Users and registration for this Instance. This does not grant access to other Users’ Personal Workspaces.',
    registrationTitle: 'Public registration',
    registrationOpenHint: 'Anyone who can reach this Instance can register and receive an independent Personal Workspace.',
    registrationClosedHint: 'Only System Administrators can create new Users. Existing Users can still sign in.',
    createHint: 'Creates an independent Personal Workspace without granting System Administrator permissions.',
    passwordHint: 'At least 10 characters. Share the initial password with this User through a secure channel.',
    creating: 'Creating…',
    saving: 'Saving…',
    userList: 'User directory',
    searchUsers: 'Search name or email',
    filterStatus: 'User status',
    allUsers: 'All statuses',
    active: 'Active',
    noUsers: 'No matching Users.',
    clearFilters: 'Clear filters',
    disableTitle: 'Disable this User?',
    disableHint: 'Ends their sign-in sessions immediately and prevents signing in again. Their Personal Workspace and content are kept. You can enable this User later.',
    cancel: 'Cancel',
    userDisabled: 'User disabled and sign-in sessions ended.',
    userEnabled: 'User enabled. They can sign in again.',
    resetPassword: 'Reset password',
    resetTitle: 'Reset this User’s password?',
    resetHint: 'A random password will be generated and all active sessions for this User will be revoked. The new password is shown only once; hand it over through a secure channel.',
    resetConfirm: 'Generate password',
    resetting: 'Generating…',
    resetDone: 'Password reset',
    resetPasswordLabel: 'New password',
    resetCopy: 'Copy',
    resetCopied: 'Copied',
    resetOnce: 'This password is shown only once and cannot be viewed again after closing.',
    resetSessions: 'All sign-in sessions for this User have been revoked.',
    resetClose: 'Close',
    mfaEnabled: 'MFA enabled',
    resetMfa: 'Reset MFA',
    resetMfaTitle: 'Reset this User’s MFA?',
    resetMfaHint: 'Turns off MFA and signs the user out of every session so they can sign in and enroll a new authenticator.',
    resetMfaConfirm: 'Reset MFA',
    resettingMfa: 'Resetting…',
    mfaResetDone: 'MFA reset and all sign-in sessions for this User have ended.',
    system: 'System status',
    google: {
      title: 'Google sign-in',
      hint: 'Lets users sign in with a Google account. A verified address that matches an existing User is linked automatically; an unknown address creates a new User and Personal Workspace only while public registration is open.',
      clientId: 'Client ID',
      clientSecret: 'Client secret',
      secretSaved: 'Saved (leave blank to keep it)',
      secretEmpty: 'Not set',
      enabled: 'Enable Google sign-in',
      save: 'Save',
      saving: 'Saving…',
      saved: 'Saved. The login page is updated.',
      clear: 'Clear these settings',
      cleared: 'Cleared; the environment defaults apply again.',
      redirectUri: 'Authorized redirect URI (add it in the Google console)',
      copy: 'Copy',
      copied: 'Copied',
      sourceEnvironment: 'The active credentials come from the environment.',
      sourceDatabase: 'The active credentials are saved on this instance.',
      sourceNone: 'No credentials are configured, so the login page hides Google.',
      envHint:
        'VN_GOOGLE_CLIENT_ID / VN_GOOGLE_CLIENT_SECRET provide the defaults; anything saved here overrides them. Clearing falls back to the environment.',
      writeOnlyHint: 'The client secret is never shown again; it can only be replaced or cleared.',
    },
  },
  logs: {
    title: 'Runtime logs',
    hint: 'API requests and provider failures: paths, status codes, error codes and latency only — never bodies, credentials or content. Kept for 7 days (VN_REQUEST_LOG_RETENTION_DAYS).',
    source: 'Log source',
    requests: 'Requests',
    failures: 'Failures',
    time: 'Time',
    level: 'Level',
    request: 'Request',
    status: 'Status',
    duration: 'Latency',
    actor: 'Actor',
    workspace: 'Workspace',
    stage: 'Stage',
    provider: 'Provider',
    error: 'Error',
    session: 'Session',
    anonymous: 'Anonymous',
    instanceScope: 'Instance',
    searchPlaceholder: 'Search path, request id, actor or message',
    pathPlaceholder: 'Path prefix, e.g. /api/sessions',
    path: 'Path',
    method: 'Method',
    from: 'From',
    to: 'To',
    clearFilters: 'Clear filters',
    allLevels: 'All levels',
    allStatuses: 'All statuses',
    allMethods: 'All methods',
    allStages: 'All stages',
    allProviders: 'All providers',
    allErrors: 'All errors',
    allWorkspaces: 'All workspaces',
    emptyRequests: 'No request logs match these filters.',
    emptyFailures: 'No failures match these filters.',
    pageInfo: 'Page {page}/{pages} · {total} rows',
    pageSize: 'Rows',
    prev: 'Previous',
    next: 'Next',
    stages: { transcription: 'Transcription', summary: 'Summary' },
  },
  audit: {
    title: 'Audit log',
    hint: 'Who changed what in which workspace — IDs and safe summaries only, never transcript or note content.',
    time: 'Time',
    action: 'Action',
    actor: 'Actor',
    workspace: 'Workspace',
    summary: 'Summary',
    resource: 'Resource',
    searchPlaceholder: 'Search user, workspace, summary or resource id',
    allActions: 'All actions',
    clearFilters: 'Clear filters',
    empty: 'No audit events match these filters.',
    instanceScope: 'Instance',
    unknownActor: 'System',
    pageInfo: 'Page {page} of {pages} · {total} events',
    pageSize: 'Per page',
    prev: 'Previous page',
    next: 'Next page',
    actions: {
      'voice_session.create': 'Session created',
      'voice_session.rename': 'Session renamed',
      'voice_session.retranscribe': 'Retranscribed',
      'voice_session.note_generate': 'Note generated',
      'voice_session.mind_map_generate': 'Mind map generated',
      'voice_session.image_summary_generate': 'Image summary generated',
      'voice_session.stage_retry': 'Stage retried',
      'voice_session.stage_cancel': 'Stage cancelled',
      'voice_session.move_in': 'Moved into workspace',
      'voice_session.move_out': 'Moved out of workspace',
      'session.delete': 'Session deleted',
      'session.restore': 'Session restored',
      'note.edit': 'Note edited',
      'transcript.edit': 'Transcript edited',
      'transcript.speaker.rename': 'Speaker renamed',
      'transcript.merge': 'Segments merged',
      'provider_config.save': 'Provider config saved',
      'provider_config.delete': 'Provider config deleted',
      'tag.create': 'Tag created',
      'tag.update': 'Tag renamed',
      'tag.delete': 'Tag deleted',
      'workspace.create': 'Workspace created',
      'workspace.rename': 'Workspace renamed',
      'workspace.hotwords': 'Terms & hotwords updated',
      'workspace.ask_settings': 'Ask AI retrieval mode updated',
      'workspace.ask_reindex': 'Ask AI index rebuilt',
      'workspace.retention_policy': 'Retention policy updated',
      'workspace.member.add': 'Member added',
      'workspace.member.remove': 'Member removed',
      'workspace.member.role_change': 'Member role changed',
      'share.create': 'Share created',
      'share.revoke': 'Share revoked',
      'user.create': 'User created',
      'user.register': 'User registered',
      'user.password_reset': 'User password reset',
      'user.password_change': 'Password changed',
      'user.mfa_enable': 'MFA enabled',
      'user.mfa_disable': 'MFA disabled',
      'user.mfa_reset': 'User MFA reset',
      'api_token.create': 'API token created',
      'api_token.rotate': 'API token rotated',
      'api_token.revoke': 'API token revoked',
      'instance.registration_policy': 'Registration policy updated',
    },
  },
  quickCreate: {
    uploadTitle: 'Upload a recording',
    uploadHint: 'Pick a file or drop it here — transcription starts automatically.',
    recordTitle: 'Browser recording',
    recordHint: 'Record the microphone or system audio; chunks upload live and transcription starts when you stop.',
    close: 'Close',
  },
  notifications: {
    title: 'Notifications',
    empty: 'No unread notifications.',
    markRead: 'Mark read',
    dismiss: 'Dismiss',
    dismissAll: 'Dismiss all',
  },
  hotwords: {
    title: 'Terms & hotwords',
    hint: 'One term per line (product names, people, jargon, easily misheard words). Saved terms bias later transcriptions (OpenAI-compatible), are used after transcription by the summary model to correct recognition errors, and guide note generation/regeneration; an already transcribed session needs a retranscription to pick them up in its transcript.',
    placeholder: 'e.g.\nVoiceNotes\nDr. Zhang\nMAI-Transcribe',
    save: 'Save',
    saving: 'Saving…',
    saved: 'Saved — future transcriptions will use these hotwords.',
    readOnlyHint: 'Only workspace admins/owners can edit.',
  },
  mindmap: {
    title: 'Mind Map',
    empty: 'The mind map is generated from the transcript once the note is ready.',
    stale: 'The transcript changed. Regenerate the note to refresh the mind map.',
    generate: 'Generate mind map',
    regenerate: 'Regenerate',
    generating: 'Generating…',
    generateFailed: 'Could not generate the mind map. Please try again.',
    exportMd: 'Export Markdown outline',
    exportMermaid: 'Export Mermaid',
    exportPng: 'Export image',
    includeTimes: 'Include times',
    includeTimesHint: 'Show each node’s time anchor in the map and in all three exports; turn it off for outline text only.',
    exportFailed: 'Export failed. Please try again.',
    collapseAll: 'Collapse all',
    widen: 'Expand to full page',
    widenExit: 'Exit full page',
    fullscreen: 'Fullscreen',
    fullscreenExit: 'Exit fullscreen',
    expandAll: 'Expand all',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    zoomReset: 'Reset view',
    hint: 'Click a node to collapse or expand its branch; click a time chip to jump to that point in the recording.',
    jumpTo: 'Jump to {time} in the recording',
  },
  imgsummary: {
    title: 'Image summary',
    empty: 'The summary card is generated from the transcript once the note is ready.',
    stale: 'The transcript changed. Regenerate the note to refresh the summary card.',
    generate: 'Generate summary card',
    regenerate: 'Regenerate',
    generating: 'Generating…',
    generateFailed: 'Could not generate the summary card. Please try again.',
    exportPng: 'Save image',
    exportFailed: 'Save failed. Please try again.',
    busy: 'A summary is still being generated. Try again once it finishes.',
    noTranscript: 'This session has no transcript yet, so there is no summary card to build.',
    noPoster: 'The model did not return poster content this time. Try generating again.',
  },
  ask: {
    tab: 'Ask AI',
    title: 'Ask AI',
    sessionTitle: 'Ask about this session',
    sessionHint: 'Answers use only this session’s transcript and note, with numbered sources.',
    workspaceTitle: 'Ask the whole workspace',
    workspaceHint: 'The workspace’s transcripts and notes become a knowledge base; answers cite sessions.',
    placeholder: 'Ask a question, e.g. what did this meeting decide?',
    send: 'Ask',
    stop: 'Stop',
    thinking: 'Thinking…',
    retrieving: 'Retrieving relevant passages…',
    indexing: 'First run: building the knowledge index…',
    sources: 'Sources',
    sourceTranscript: 'Transcript',
    sourceNote: 'Note',
    emptySession: 'No transcript or note yet. Ask again once transcription completes.',
    emptyWorkspace: 'This workspace has no transcripts to search yet.',
    error: 'Ask AI failed',
    notConfigured: 'No summary provider is configured, so answers cannot be generated.',
    suggestionsSession: ['What were the key decisions?', 'What action items and owners came up?', 'Summarize this recording in three sentences.'],
    suggestionsWorkspace: ['What topics came up recently?', 'Which sessions mention the budget?', 'Summarize recent decisions and follow-ups.'],
    disclaimer: 'AI-generated; check the cited sources.',
    exportChat: 'Export chat',
    exporting: 'Exporting…',
    exportFailed: 'Export failed. Please try again.',
    uncitedSources: 'Also retrieved, not cited ({count})',
    showUncitedSources: 'Show {count} more (jump to the audio)',
    hideUncitedSources: 'Hide the other passages',
    playMoment: 'Play this moment',
  },
  settings: {
    title: 'Settings',
    account: 'User profile',
    appearance: 'Appearance',
    admin: 'System administration',
    workspace: 'Workspace',
    tabAccount: 'Account',
    tabWorkspace: 'Workspace',
    changePasswordTitle: 'Change password',
    changePasswordHint: 'This device stays signed in; sign-in sessions on other devices end immediately.',
    confirmPassword: 'Confirm new password',
    passwordMismatch: 'The two new passwords do not match.',
    currentPasswordWrong: 'Current password is incorrect.',
    passwordChanged: 'Password changed.',
    passwordChangedHint: 'Sign-in sessions on other devices have ended.',
    changePassword: 'Save new password',
    changingPassword: 'Saving…',
    mfa: {
      title: 'Two-factor authentication (MFA)',
      description: 'Add a one-time authenticator app code to password sign-in. Once enabled, signing in also requires a code or a recovery code.',
      statusEnabled: 'Enabled',
      statusDisabled: 'Not enabled',
      recoveryRemaining: '{count} one-time recovery codes remaining',
      enable: 'Enable two-factor authentication',
      setupHint: 'Scan the QR code with an authenticator app or enter the key manually, then confirm with the 6-digit code it shows.',
      scanHint: 'Authenticator QR code',
      manualKey: 'Manual key',
      codeLabel: '6-digit code',
      codeHint: 'Enter the current 6-digit number shown by your authenticator.',
      confirm: 'Confirm and enable',
      confirming: 'Confirming…',
      cancel: 'Cancel',
      recoveryTitle: 'Save recovery codes',
      recoveryHint: 'These recovery codes are shown only once. Each works once if you lose your authenticator — save them now.',
      copyCodes: 'Copy recovery codes',
      copied: 'Copied',
      disableTitle: 'Disable two-factor authentication',
      disableHint: 'Confirm your current password and enter a verification code or a recovery code. Other signed-in devices will be signed out.',
      password: 'Current password',
      disable: 'Disable two-factor authentication',
      disabling: 'Disabling…',
      noPassword: 'This account has no password sign-in, so two-factor authentication cannot be enabled.',
      successEnabled: 'Two-factor authentication enabled.',
      successDisabled: 'Two-factor authentication disabled.',
    },
    apiTokens: {
      title: 'API tokens',
      description:
        'Credentials for scripts, the command line or any outside client. Each token carries your own account access and can be rotated or revoked at any time; the secret is shown once, when it is created or rotated.',
      name: 'Name',
      namePlaceholder: 'e.g. backup script, monitoring dashboard',
      scope: 'Access',
      scopeRead: 'Read-only',
      scopeFull: 'Full access',
      scopeReadHint: 'Can query and download (GET requests) but change nothing.',
      scopeFullHint: 'Acts as you: it can read and write everything your role allows.',
      expiry: 'Expires',
      expiryHint: 'Leave empty to never expire; after the date the token stops working.',
      create: 'Create token',
      creating: 'Creating…',
      listEmpty: 'No API tokens yet.',
      created: 'Created',
      lastUsed: 'Last used',
      neverUsed: 'Never used',
      expires: 'Expires',
      neverExpires: 'Never',
      rotate: 'Rotate',
      rotating: 'Rotating…',
      revoke: 'Revoke',
      revoking: 'Revoking…',
      confirmRevoke: 'Scripts using this token stop working immediately.',
      confirmCancel: 'Cancel',
      secretHint: 'Copy it now: the secret is shown once and cannot be viewed again.',
      hideSecret: 'Saved it, close',
      copy: 'Copy',
      copied: 'Copied',
      usage: 'Call with the Authorization: Bearer <secret> header; pick a workspace with x-workspace-id (Personal Workspace by default).',
      actionFailed: 'That did not work. Try again.',
      nameRequired: 'Give the token a name first.',
    },
    ask: {
      title: 'Ask AI knowledge base',
      description: 'Workspace ask can query everything in the workspace. Keyword retrieval works with no extra setup; vector retrieval recalls semantically but needs a pgvector database and an embedding provider, plus extra storage.',
      mode: 'Retrieval',
      keyword: 'Keyword (default)',
      keywordHint: 'Uses the existing search projection; no extra configuration or storage.',
      vector: 'Vector',
      vectorHint: 'Needs a pgvector database and an embedding provider; the first question builds the index.',
      save: 'Save',
      saving: 'Saving…',
      saved: 'Saved.',
      reindex: 'Rebuild index',
      reindexing: 'Rebuilding…',
      reindexed: 'Index cleared; the next question rebuilds it.',
      embeddingMissing: 'No embedding provider is configured, so vector retrieval will fail.',
      adminOnly: 'Only a workspace owner or administrator can change this.',
    },
  },
  providers: {
    title: 'Processing providers',
    description:
      'Choose the default provider for transcription and note generation separately. Credentials are encrypted and never shown again.',
    transcription: 'Transcription',
    transcriptionFallback: 'Transcription fallback',
    summaryFallback: 'Summary fallback',
    fallbackHint:
      'Used automatically when the primary provider keeps failing; without one the stage fails as before.',
    summary: 'Summary',
    embedding: 'Embeddings',
    provider: 'Provider',
    model: 'Model',
    baseUrl: 'Service URL',
    credential: 'API key',
    credentialHint: 'Leave empty to keep the stored key; submit an empty value to clear it.',
    validate: 'Validate',
    validateHint:
      'Summary sends one real completion (1 token), so the URL, model and key are proven together; transcription and embeddings only check the model list.',
    save: 'Save',
    clear: 'Clear configuration',
    saving: 'Saving…',
    validating: 'Validating…',
    savedOk: 'Saved.',
    validatedOk: 'Validation passed.',
    clearedOk: 'Cleared.',
    stored: 'Configured',
    notConfigured: 'Not configured',
  },
  transcriptEdit: {
    edit: 'Edit',
    save: 'Save',
    cancel: 'Cancel',
    merge: 'Merge',
    renameSpeaker: 'Rename speaker',
    staleNote: 'This note may be out of date: the transcript changed after it was generated.',
    regenerateNote: 'Regenerate note from the latest transcript',
    regenerateNoteHint: 'Regenerating never overwrites the current note automatically.',
    conflict: 'The transcript was updated by another edit. Please reload.',
  },
  note: {
    title: 'Note',
    empty: 'No note yet.',
    generatedFrom: 'Generated from transcript revision',
    edit: 'Edit',
    save: 'Save',
    saving: 'Saving…',
    saved: 'Saved.',
    conflict: 'The note changed elsewhere. Reload to see the current version.',
    reload: 'Reload',
    generate: 'Generate note',
    generating: 'Generating note…',
    generateHint: 'A completed transcript is required first.',
    noteLanguage: 'Note language',
  },
  notePreview: {
    regenerate: 'Regenerate note',
    generating: 'Generating preview…',
    title: 'Note preview (the current note is unchanged)',
    sourceRevision: 'Based on transcript revision',
    accept: 'Accept and replace current note',
    reject: 'Discard preview',
    acceptStale: 'Confirm acceptance',
    confirmStale: 'The transcript changed after this preview was generated. Confirm whether to accept it anyway.',
    stale: 'The transcript has changed. Confirm to accept this preview anyway.',
    alreadyRunning: 'A note preview is already generating. Check back shortly.',
  },
  export: {
    title: 'Export',
    hint: 'Exports always reflect the currently saved version.',
    choose: 'Choose export contents and format',
    format: 'Export format',
    content: 'Content to export',
    note: 'Summary',
    transcript: 'Transcript',
    both: 'Summary and transcript',
    markdown: 'Markdown',
    plainText: 'Plain text',
    pdf: 'PDF',
    word: 'Word',
    html: 'HTML page',
    json: 'JSON data',
    srt: 'SRT subtitles',
    timestamps: 'Include timestamps in transcript',
    download: 'Export and download',
  },
  player: {
    title: 'Recording playback',
    play: 'Play',
    pause: 'Pause',
    back10: 'Back 10 seconds',
    forward10: 'Forward 10 seconds',
    speed: 'Playback speed',
    jumpTo: 'Jump to',
    filterSpeakers: 'Filter by speaker',
    renameSpeakerHint: 'Double-click to rename',
    recordingMissing: 'The recording file is missing, so playback is unavailable.',
    onlySelected: 'Show selected only',
    clearSpeakerFilter: 'Clear filter',
    searchTranscript: 'Search transcript',
    searchNoMatch: 'No matches',
    prevMatch: 'Previous match',
    nextMatch: 'Next match',
    seekSlider: 'Playback position',
  },
  share: {
    title: 'Share note and transcript',
    hint: 'Share the note (when available) and transcript with a read-only link. Set an optional password and expiry. The link is shown only once; save it somewhere safe.',
    includeTranscript: 'Include transcript',
    includeAudio: 'Allow access to the original audio',
    password: 'Access password (optional)',
    passwordHint: 'At least 6 characters',
    expiresAt: 'Expires at (optional)',
    create: 'Create share link',
    creating: 'Creating…',
    copy: 'Copy link',
    copied: 'Link copied',
    revoke: 'Revoke',
    revoked: 'Revoked',
    expired: 'Expired',
    active: 'Active',
    accessCount: 'Views',
    noShares: 'No share links yet.',
    linkReady: 'Share link created:',
    createFailed: 'Could not create the share link. Please try again.',
    cancel: 'Cancel',
    delete: 'Delete',
    deleteFailed: 'Could not delete the link. Please try again.',
    passwordProtected: 'Password protected',
    existingShares: 'Existing links',
    linkColumn: 'Link',
    showLink: 'Show link',
    hideLink: 'Hide link',
    createdColumn: 'Created',
    expiresColumn: 'Expires',
    audioColumn: 'Audio',
    actionsColumn: 'Actions',
    neverExpires: 'Never',
    pageInfo: 'Page {page} of {pages} · {total} links',
    pageSizeLabel: 'Per page',
    prev: 'Previous page',
    next: 'Next page',
    publicTitle: 'Shared content',
    unlock: 'View content',
    passwordRequired: 'This share is password-protected.',
    wrongPassword: 'Incorrect password. Please try again.',
    unavailable: 'This share link is invalid, expired, or revoked.',
    speaker: 'Speaker',
    time: 'Time',
    downloadPdf: 'Download PDF',
    downloadWord: 'Download Word',
    downloadSrt: 'Download SRT subtitles',
    exportFailed: 'Export failed. Please try again.',
    downloadText: 'Download plain text',
    downloadMarkdown: 'Download Markdown',
    readOnly: 'Read-only share',
    publicHint: 'Read the shared content and explore the full transcript when included.',
    noteTitle: 'Note',
    transcriptTitle: 'Transcript',
    contents: 'Shared content navigation',
    loading: 'Loading shared content…',
    unavailableTitle: 'Share unavailable',
    loadFailedTitle: 'Unable to load content',
    loadFailed: 'There was a connection problem. Please try again.',
    rateLimited: 'Too many requests. Please wait before trying again.',
    contactOwner: 'Ask the sender for a new share link.',
    retry: 'Try again',
    accessPassword: 'Access password',
    passwordHelp: 'Enter the password provided by the sender to read this content.',
    unlocking: 'Verifying…',
    emptyTitle: 'No shared content yet',
    emptyContent: 'There is no note or transcript to display. Please contact the sender.',
    emptyNote: 'This note has no content yet.',
    emptyTranscript: 'This transcript has no segments yet.',
    noteTable: 'Note table',
    completedItem: 'Completed action item',
    openItem: 'Incomplete action item',
    language: 'Transcript language',
    showTimestamps: 'Show timestamps',
    exportFormat: 'Transcript download format',
    downloading: 'Preparing…',
    downloadTranscript: 'Download transcript',
    privacyHint: 'This page is read-only. Original recordings are not shared.',
    privacyHintAudio: 'This page is read-only; the original recording can be played as allowed by the sender.',
  },
  processing: {
    stageFailed: 'Processing failed',
    retry: 'Retry this stage',
    cancel: 'Cancel processing',
    cancelNote: 'Third-party calls may not stop immediately, and costs may already be incurred.',
    cancelling: 'Cancellation requested — waiting for the external call to return.',
    cancelled: 'Cancelled.',
    effectiveProvider: 'Retry will use',
    providerUsed: 'Provider used',
    detectedLanguage: 'Detected language',
    transcribing: 'Transcribing — refresh in a moment to see the result.',
    configuredProvider: 'Configured transcription provider',
    providerNotConfigured: 'No transcription provider is configured.',
    transcriptionDuration: 'Transcription time',
    retranscribe: 'Adjust settings and retranscribe',
    retranscribeHint: 'Retranscription may incur provider costs. On success, it replaces the current transcript; the existing note is not regenerated.',
    retranscribing: 'Submitting…',
    retranscribeQueued: 'Retranscription queued.',
    noteDuration: 'Note generation time',
  },
  logout: 'Sign out',
};

export const dictionaries: Record<UiLocale, Dict> = { zh, en };

export type Dictionary = Dict;

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}
