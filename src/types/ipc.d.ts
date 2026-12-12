declare global {
  interface LXScriptInfo {
    name?: string
    description?: string
    author?: string
    homepage?: string
    version?: string
  }
  interface LXScriptHealth {
    at?: number
    initOk?: boolean
    initMs?: number
    initCount?: number
    initError?: string
    urlOk?: boolean
    urlMs?: number
    urlTotal?: number
    urlError?: string
    /** 按平台拆分的取链结果（源支持多平台时分别记录） */
    platforms?: Record<string, { ok: boolean; ms: number; error?: string }>
  }
  interface LXScriptInfoFull extends LXScriptInfo {
    id: string
    allowShowUpdateAlert: boolean
    fileName: string
    fileDesc: string
    /** 原始描述（不含测速信息），每次测速结果写回时以此为基础重建 */
    baseDesc?: string
    /** 脚本声明支持的源与音质，加载后持久化，供轮换模式下未加载时路由 */
    sources?: Record<string, string[]>
    /** 远程源的导入地址，用于定时自动更新 */
    srcUrl?: string
    /** 测速统计 */
    health?: LXScriptHealth
  }

  interface IPCIsolateObject {
    setupEnv: (scriptInfo: LXScriptInfo, rawScript: string) => Promise<void>
    getMusicUrl: (musicInfo: unknown, type: string) => Promise<string>
    setEnabledSourceLogout: (enabled: boolean) => Promise<void>
  }
  interface IPCEXtensionRequestOptions {
    url: string
    method?: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'DELETE' | 'OPTIONS' | 'PATCH'
    query?: Record<string, string | number | null | undefined | boolean>
    headers?: Record<string, string>
    timeout?: number
    maxRedirect?: number
    json?: Record<string, unknown>
    form?: Record<string, string | number | null | undefined | boolean>
    binary?: Uint8Array
    text?: string
    formdata?: Record<string, string | Uint8Array>
    xml?: string
    needRaw?: boolean
  }
  interface IPCExtensionObject {
    request: (options: IPCEXtensionRequestOptions) => Promise<{
      statusCode?: number
      // statusMessage?: string
      headers: Record<string, string | string[] | undefined>
      body: unknown
    }>
    log: (...args: unknown[]) => Promise<void>
    error: (...args: unknown[]) => Promise<void>
    warn: (...args: unknown[]) => Promise<void>
    debug: (...args: unknown[]) => Promise<void>

    inited: (info: Record<string, string[]> | null, status: boolean, errorMessage?: string) => Promise<void>
    showUpdateAlert: (log: string, updateUrl?: string) => Promise<void>
  }
}

export {}
