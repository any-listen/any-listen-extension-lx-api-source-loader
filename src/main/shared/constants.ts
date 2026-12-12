export const EXTENSION = {
  storageDir: '@storage',
  extensionDir: '@root',
} as const

/** 宿主 MAX_ISOLATE_CONTEXTS = 5：同时存在的隔离上下文超过 5 个时创建直接抛错 */
export const MAX_SCRIPTS = 5

/** 单次取链调用的默认超时（毫秒），可被设置项 methodTimeout 覆盖 */
export const METHOD_TIMEOUT_DEFAULT = 10_000
export const METHOD_TIMEOUT_MIN = 1_000
export const METHOD_TIMEOUT_MAX = 120_000

/** 一键检测：搜索/取链没有搜索接口，只测初始化，超时取 methodTimeout 与此处上限的较大者 */
export const HEALTH_INIT_TIMEOUT = 15_000
/** 检测并发：临时上下文数量，留足余量给宿主 5 个上限 */
export const HEALTH_CONCURRENCY = 2

/** 检测用的默认关键词（LX 脚本暂无搜索接口，仅作展示/后续扩展） */
export const PROBE_QUERY_DEFAULT = '周杰伦'

/** 支持的平台代号（与 LX 协议一致） */
export const PLATFORMS = ['kw', 'kg', 'tx', 'wy', 'mg'] as const
export type Platform = (typeof PLATFORMS)[number]

/** 设置项里每个平台的优先级配置键 */
export const PLATFORM_PRIORITY_KEYS: Record<Platform, string> = {
  kw: 'platformPriorityKw',
  kg: 'platformPriorityKg',
  tx: 'platformPriorityTx',
  wy: 'platformPriorityWy',
  mg: 'platformPriorityMg',
}

export const CONFIG_KEYS = {
  imported: 'importedScriptSources',
  /** 每源启用的平台：`源名:kw,tx|源B:wy`，未出现的源启用其声明的全部平台 */
  scriptPlatforms: 'scriptPlatforms',
  enabled: 'enabledScripts',
  rotation: 'rotationEnabled',
  methodTimeout: 'methodTimeout',
  probeQuery: 'probeQuery',
  updateInterval: 'updateIntervalHours',
  cache: 'enabledCache',
  sourceLogout: 'enabledSourceLogout',
  /** 取链测速各源使用的音乐 ID */
  probeIdKw: 'probeIdKw',
  probeIdKg: 'probeIdKg',
  probeIdTx: 'probeIdTx',
  probeIdWy: 'probeIdWy',
  probeIdMg: 'probeIdMg',
} as const

/**
 * 各源取链测速的默认音乐 ID（广为流传的公开示例值，用户可在设置中修改）。
 * 这些值仅用于测速，不参与实际播放。
 */
export const PROBE_IDS: Record<string, { key: string; defaultId: string; name: string }> = {
  kw: { key: CONFIG_KEYS.probeIdKw, defaultId: '382425', name: '酷我' },
  kg: { key: CONFIG_KEYS.probeIdKg, defaultId: '08228af3cb404e8a4e7e9871bf543ff6', name: '酷狗' },
  tx: { key: CONFIG_KEYS.probeIdTx, defaultId: '0039MnYb0qxYhV', name: '企鹅' },
  wy: { key: CONFIG_KEYS.probeIdWy, defaultId: '186016', name: '网易' },
  mg: { key: CONFIG_KEYS.probeIdMg, defaultId: '1002531572', name: '咪咕' },
}

export const SCRIPT_DIR = 'scripts'
