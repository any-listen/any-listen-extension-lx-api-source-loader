import { createMessage2Call } from 'message2call'

import { readMethodTimeout, resolveEnabled } from '../enabled'
import {
  CONFIG_KEYS,
  EXTENSION,
  HEALTH_INIT_TIMEOUT,
  MAX_SCRIPTS,
  PLATFORMS,
  PLATFORM_PRIORITY_KEYS,
  type Platform,
} from '../shared/constants'
import { buildRoutePlan, type RoutePlan, type ScriptEntry } from '../shared/routing'
import { app, configuration, console, createIsolateContext, t } from '../shared/hostAPI'
import { getAllScriptInfos, getScript, getScriptInfo, updateScriptHealth, updateScriptSources } from '../shared/lxSourceManage'
import { verifyUrl } from '../shared/utils'
import { exposeObject } from './exposeObject'

const QUALITIES = ['128k', '192k', '320k', 'wav', 'flac', 'flac24bit', 'dolby', 'master'] as const

type RuntimeState = 'idle' | 'loading' | 'ready' | 'error'

/** 取链结果被动统计，节流后写回 fileDesc */
interface UrlStat {
  ok: number
  fail: number
  costMs: number
}
const urlStats = new Map<string, UrlStat>()
let healthFlushTimer: ReturnType<typeof setTimeout> | null = null

const shortError = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error)
  return message.split('\n')[0]!.slice(0, 120)
}

const withTimeout = <T>(promise: Promise<T>, ms: number, label: string): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const guard = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timeout after ${ms}ms`)), ms)
  })
  return Promise.race([promise, guard]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}

/** 调度测速结果写回，避免每次取链都写配置 */
const scheduleHealthFlush = (): void => {
  if (healthFlushTimer) return
  healthFlushTimer = setTimeout(() => {
    healthFlushTimer = null
    const patches: Record<string, Partial<LXScriptHealth>> = {}
    for (const [id, stat] of urlStats) {
      const total = stat.ok + stat.fail
      if (!total) continue
      patches[id] = {
        urlOk: stat.ok > 0,
        urlMs: Math.round(stat.costMs / total),
        urlTotal: total,
      }
    }
    urlStats.clear()
    if (Object.keys(patches).length) {
      void updateScriptHealth(patches).catch((error: unknown) => {
        console.error(`[lx] flush health failed: ${shortError(error)}`)
      })
    }
  }, 3000)
}

const recordUrl = (id: string, ok: boolean, costMs: number): void => {
  const stat = urlStats.get(id) ?? { ok: 0, fail: 0, costMs: 0 }
  if (ok) stat.ok++
  else stat.fail++
  stat.costMs += costMs
  urlStats.set(id, stat)
  scheduleHealthFlush()
}

/** 单个脚本的隔离运行时，封装上下文生命周期与能力上报 */
class ScriptRuntime {
  state: RuntimeState = 'idle'
  sources: Record<string, string[]> | null = null
  useCount = 0
  lastUsedAt = 0
  lastError: string | null = null

  private isolate: AnyListen_API.IsolateContext | null = null
  private remote: IPCIsolateObject | null = null
  private loading: Promise<void> | null = null
  private initedPromise: Promise<Record<string, string[]> | null> | null = null

  constructor(
    readonly id: string,
    readonly info: LXScriptInfoFull,
    readonly script: string,
    readonly enabledSourceLogout: boolean
  ) {}

  get name(): string {
    return this.info.name || this.info.fileName || this.id
  }

  beginUse(): void {
    this.useCount++
    this.lastUsedAt = Date.now()
  }

  endUse(): void {
    this.useCount = Math.max(0, this.useCount - 1)
    this.lastUsedAt = Date.now()
  }

  touch(): void {
    this.lastUsedAt = Date.now()
  }

  ensureReady(): Promise<void> {
    if (this.state === 'ready') return Promise.resolve()
    if (this.loading) return this.loading
    this.loading = this.load().finally(() => {
      this.loading = null
    })
    return this.loading
  }

  private async load(): Promise<void> {
    this.state = 'loading'
    this.lastError = null
    const self = this

    let resolveInited!: (sources: Record<string, string[]> | null) => void
    this.initedPromise = new Promise<Record<string, string[]> | null>((resolve) => {
      resolveInited = resolve
    })

    let send: (data: unknown) => void = () => {}
    const msg2call = createMessage2Call<IPCIsolateObject>({
      exposeObj: {
        ...exposeObject,
        async inited(info: Record<string, string[]> | null, status: boolean, errorMessage?: string) {
          if (status === true || status == null) {
            resolveInited((info ?? {}) as Record<string, string[]>)
          } else {
            resolveInited(null)
            console.error(`[${self.name}] init failed: ${errorMessage ?? 'Unknown error'}`)
          }
        },
        async showUpdateAlert(log: string, url?: string) {
          void app.showMessage(
            t('isolate.updateAvailable', {
              name: self.name,
              log: typeof log === 'string' ? log : JSON.stringify(log),
            }),
            { type: 'info' }
          )
          if (url) console.log(`[${self.name}] update url: ${url}`)
        },
      },
      sendMessage(data) {
        send(data)
      },
      isSendErrorStack: true,
      timeout: 0,
    })

    let isolate: AnyListen_API.IsolateContext | null = null
    try {
      isolate = await createIsolateContext((data) => {
        msg2call.message(data)
      })
      send = (data) => {
        void isolate?.sendMessage(data).catch((error: unknown) => {
          console.error(`[${self.name}] send message failed: ${shortError(error)}`)
        })
      }
      await isolate.runFile(`${EXTENSION.extensionDir}/resources/isolate-preload.js`)
      const remote = msg2call.remote as IPCIsolateObject
      await remote.setEnabledSourceLogout(this.enabledSourceLogout)
      await remote.setupEnv(this.info, this.script)
      await isolate.run(this.script)

      const sources = await withTimeout(this.initedPromise!, HEALTH_INIT_TIMEOUT, `script ${self.name} init`)
      if (sources == null) throw new Error(t('error.initScriptsFailed', { message: 'Script reported init failure' }))

      this.sources = sources
      this.isolate = isolate
      this.remote = remote
      this.state = 'ready'
      console.log(
        `[${this.name}] loaded: ${Object.entries(sources)
          .map(([k, v]) => `${k}:${v.join('|')}`)
          .join('; ')}`
      )
    } catch (error) {
      this.lastError = shortError(error)
      this.state = 'error'
      if (isolate) await isolate.destroy().catch(() => {})
      this.isolate = null
      this.remote = null
      throw error
    }
  }

  /** 取链调用，带超时强制：超时销毁上下文，下次调用重新加载 */
  async getMusicUrl(musicInfo: unknown, type: string): Promise<string> {
    await this.ensureReady()
    const remote = this.remote
    if (!remote) throw new Error(t('error.loadScriptFailed', { name: this.name, message: 'Not ready' }))
    const timeout = await readMethodTimeout()
    try {
      return await withTimeout(remote.getMusicUrl(musicInfo, type), timeout, `script ${this.name} getMusicUrl`)
    } catch (error) {
      if (/timeout/i.test(shortError(error))) {
        this.state = 'error'
        await this.dispose('timeout').catch(() => {})
      }
      throw error
    }
  }

  async dispose(reason = 'dispose'): Promise<void> {
    const isolate = this.isolate
    this.isolate = null
    this.remote = null
    if (isolate) await isolate.destroy().catch(() => {})
    if (this.state !== 'error') this.state = 'idle'
    console.log(`[${this.name}] disposed (${reason})`)
  }
}

/** 运行中的上下文池，size 始终不超过宿主的 MAX_SCRIPTS */
const runtimes = new Map<string, ScriptRuntime>()
/** 脚本能力缓存：加载过的脚本即使被回收，也记得它支持哪些源 */
const sourceCache = new Map<string, Record<string, string[]>>()

let suspendDepth = 0
let syncChain: Promise<void> = Promise.resolve()

export const getRuntimeList = (): ScriptRuntime[] => [...runtimes.values()]

/** 挑一个空闲且最久未用的运行时做回收目标 */
const pickIdleVictim = (excludeIds: Set<string> = new Set()): ScriptRuntime | null => {
  let victim: ScriptRuntime | null = null
  for (const runtime of runtimes.values()) {
    if (runtime.useCount > 0) continue
    if (excludeIds.has(runtime.id)) continue
    if (!victim || runtime.lastUsedAt < victim.lastUsedAt) victim = runtime
  }
  return victim
}

const loadRuntime = async (id: string): Promise<ScriptRuntime | null> => {
  const info = await getScriptInfo(id)
  if (!info) {
    console.error(`[lx] no script info found for id ${id}`)
    return null
  }
  const [rawLogout] = await configuration.getConfigs<[boolean]>([CONFIG_KEYS.sourceLogout])
  const script = await getScript(id)
  const runtime = new ScriptRuntime(id, info, script, rawLogout === true)
  runtimes.set(id, runtime)
  try {
    await runtime.ensureReady()
    const sources = runtime.sources ?? {}
    sourceCache.set(id, sources)
    void updateScriptSources(id, sources).catch((error: unknown) => {
      console.error(`[lx] persist sources failed: ${shortError(error)}`)
    })
  } catch (error) {
    console.error(t('error.loadScriptFailed', { name: runtime.name, message: shortError(error) }))
  }
  return runtime
}

/**
 * 取一个可用运行时：已加载直接用；没有则按需加载，必要时回收一个空闲上下文。
 * VM 轮换的核心入口。
 */
export const ensureRuntime = async (id: string): Promise<ScriptRuntime | null> => {
  const existing = runtimes.get(id)
  if (existing) {
    existing.touch()
    if (existing.state !== 'ready') await existing.ensureReady().catch(() => {})
    return existing
  }

  if (runtimes.size >= MAX_SCRIPTS) {
    const victim = pickIdleVictim(new Set([id]))
    if (!victim) {
      console.warn(`[lx] no idle context to recycle for ${id}`)
      return null
    }
    console.log(`[lx] rotating out ${victim.name} -> ${id}`)
    await victim.dispose('rotation')
    runtimes.delete(victim.id)
  }

  return loadRuntime(id)
}

/** 依据配置对齐运行时：停用的销毁，新启用的加载；串行执行避免并发抖动 */
const doSync = async (): Promise<void> => {
  const state = await resolveEnabled()
  const enabledSet = new Set(state.effective)

  if (!state.rotationEnabled && state.overflow > 0) {
    console.warn(
      `[lx] ${state.all.length} source(s) enabled but only ${MAX_SCRIPTS} can be loaded at once (host limit); ` +
        `${state.overflow} left idle — enable "VM rotation" to use them all`
    )
  }

  // 停用/删除的运行时一律销毁（正在调用的等下一轮）
  for (const [id, runtime] of [...runtimes]) {
    if (enabledSet.has(id) || runtime.useCount > 0) continue
    await runtime.dispose('disabled')
    runtimes.delete(id)
  }

  if (state.rotationEnabled) {
    // 轮换模式下预热前 MAX_SCRIPTS 个，其余按需加载
    for (const id of state.effective.slice(0, MAX_SCRIPTS)) {
      if (!runtimes.has(id)) await loadRuntime(id)
    }
    return
  }

  for (const id of state.effective) {
    if (!runtimes.has(id)) await loadRuntime(id)
  }
}

export const syncRuntimes = (): Promise<void> => {
  if (suspendDepth > 0) return Promise.resolve()
  syncChain = syncChain.then(doSync, doSync)
  return syncChain.catch(() => {})
}

/** 批量操作期间挂起自动同步，结束后统一对齐一次 */
export const withSyncSuspended = async <T>(fn: () => Promise<T>): Promise<T> => {
  suspendDepth++
  try {
    return await fn()
  } finally {
    suspendDepth--
    if (suspendDepth === 0) await syncRuntimes()
  }
}

export const disposeAll = async (reason = 'unload'): Promise<void> => {
  await Promise.all([...runtimes.values()].map((runtime) => runtime.dispose(reason)))
  runtimes.clear()
}

/** 读取平台优先级配置（每平台一项） */
const readPlatformPriority = async (): Promise<Partial<Record<Platform, string>>> => {
  const platforms = PLATFORMS
  const keys = platforms.map((platform) => PLATFORM_PRIORITY_KEYS[platform])
  const values = await configuration.getConfigs<Array<string | null>>(keys)
  const result: Partial<Record<Platform, string>> = {}
  platforms.forEach((platform, index) => {
    const value = values[index]
    if (typeof value === 'string' && value.trim()) result[platform] = value
  })
  return result
}

/** 构建当前配置下的平台路由 */
const buildCurrentRoutePlan = async (): Promise<RoutePlan> => {
  const [state, infos, priority, rawScriptPlatforms] = await Promise.all([
    resolveEnabled(),
    getAllScriptInfos(),
    readPlatformPriority(),
    configuration
      .getConfigs<[string | null]>([CONFIG_KEYS.scriptPlatforms])
      .then(([value]) => (typeof value === 'string' ? value : '')),
  ])
  const scripts: ScriptEntry[] = infos.map((info) => ({
    id: info.id,
    name: info.name ?? '',
    fileName: info.fileName ?? '',
    // 能力优先取运行时/内存缓存，其次持久化（重启后未加载脚本靠它路由）
    sources: runtimes.get(info.id)?.sources ?? sourceCache.get(info.id) ?? info.sources ?? {},
  }))
  return buildRoutePlan(scripts, state.effective, priority, rawScriptPlatforms)
}

/** 找一个能处理指定平台与音质的脚本（按平台优先级） */
const findTargetScript = async (
  musicInfo: AnyListen_API.MusicInfoOnline,
  type: string,
  excludeIds: string[]
): Promise<[string, string] | null> => {
  const source = musicInfo.meta?.source as string | undefined
  if (!source) return null

  const plan = await buildCurrentRoutePlan()
  const candidates = (plan.platforms[source] ?? []).filter((id) => !excludeIds.includes(id))
  if (!candidates.length) return null

  const startIdx = Math.max(0, QUALITIES.indexOf(type as (typeof QUALITIES)[number]))
  for (let i = startIdx; i >= 0; i--) {
    const quality = QUALITIES[i]!
    for (const id of candidates) {
      const sources =
        runtimes.get(id)?.sources ?? sourceCache.get(id) ?? (await getScriptInfo(id))?.sources
      if (!sources?.[source]?.includes(quality)) continue
      return [id, quality]
    }
  }
  return null
}

/**
 * 取链主入口：按优先级与音质降级找脚本，轮换模式下按需加载，
 * 失败时排除该脚本重试；成功/失败均计入被动测速统计。
 */
export const getMusicUrl = async (
  musicInfo: AnyListen_API.MusicInfoOnline,
  type: string,
  excludeIds: string[] = []
): Promise<string> => {
  const target = await findTargetScript(musicInfo, type, excludeIds)
  if (!target) throw new Error('No script found to handle this request')

  const [id, quality] = target
  const runtime = await ensureRuntime(id)
  if (!runtime) throw new Error(`Script ${id} not available`)

  runtime.beginUse()
  const started = Date.now()
  try {
    const url = await runtime.getMusicUrl(musicInfo, quality)
    const verified = await verifyUrl(url)
    recordUrl(id, true, Date.now() - started)
    return verified
  } catch (error) {
    recordUrl(id, false, Date.now() - started)
    console.error(
      `[${runtime.name} - ${musicInfo.name}(${musicInfo.meta?.source}, ${quality})] ${shortError(error)}`
    )
    return getMusicUrl(musicInfo, type, [...excludeIds, id])
  } finally {
    runtime.endUse()
  }
}

/**
 * 合成用于取链探测的 musicInfo。
 *
 * 必须按 LX 自定义源协议提供**顶层扁平字段**：脚本用 `musicInfo.songmid` 取 ID，
 * 隔离层也会读 `musicInfo.source` 来分派平台。同时保留宿主格式的 `meta`，
 * 兼容部分脚本读 meta 的写法。
 */
const buildProbeMusicInfo = (
  source: string,
  id: string,
  quality: string,
  query: string
): AnyListen_API.MusicInfoOnline => {
  const qualitys = Object.fromEntries([[quality, { size: 0 }]]) as Record<string, { size: number }>
  const aliases = {
    songmid: id,
    hash: id,
    songId: id,
    musicId: id,
    copyrightId: id,
    strMediaMid: id,
    mediaMid: id,
    albumMid: '',
    albumId: '',
    lrcUrl: '',
    mrcUrl: '',
    trcUrl: '',
  }
  return {
    // ---- LX 扁平格式（脚本按官方协议解构）----
    name: query,
    singer: '测速',
    source,
    interval: '00:00',
    albumName: '',
    typeUrl: {},
    types: { [quality]: {} },
    ...aliases,
    // ---- 宿主格式（兼容读 meta 的脚本）----
    id: `probe-${source}`,
    isLocal: false,
    meta: {
      source,
      qualitys,
      ...aliases,
    },
  } as unknown as AnyListen_API.MusicInfoOnline
}

/**
 * 一键测速探针：临时加载脚本，先测初始化，再用配置的音乐 ID 逐源测取链，
 * 用完立即销毁上下文（宿主上限 5 个，检测期间保持占用最小）。
 */
export const probeScript = async (
  info: LXScriptInfoFull,
  probeIds: Record<string, string>,
  query: string,
  enabledPlatforms?: string[]
): Promise<LXScriptHealth> => {
  const result: LXScriptHealth = {
    initOk: false,
    initMs: 0,
    initError: undefined,
  }
  const started = Date.now()
  const [rawLogout] = await configuration.getConfigs<[boolean]>([CONFIG_KEYS.sourceLogout])
  const script = await getScript(info.id)
  const runtime = new ScriptRuntime(info.id, info, script, rawLogout === true)
  try {
    await runtime.ensureReady()
    result.initOk = true
    result.initCount = Object.values(runtime.sources ?? {}).reduce((sum, list) => sum + list.length, 0)
    await updateScriptSources(info.id, runtime.sources ?? {}).catch(() => {})

    // 逐个平台测取链，分别记录（源支持多平台时各自展示）
    const sources = runtime.sources ?? info.sources ?? {}
    const allowed = enabledPlatforms?.length ? new Set(enabledPlatforms) : null
    const platformResults: Record<string, { ok: boolean; ms: number; error?: string }> = {}
    let urlTotal = 0
    let urlMsSum = 0
    let urlOkCount = 0
    let lastUrlError: string | undefined
    for (const source of Object.keys(sources)) {
      if (allowed && !allowed.has(source)) continue
      const id = probeIds[source]
      const qualitys = sources[source] ?? []
      if (!id || !qualitys.length) continue
      // 优先用最低音质探测：字段要求最少，成功率最高
      const quality = qualitys.includes('128k') ? '128k' : qualitys[0]!
      const musicInfo = buildProbeMusicInfo(source, id, quality, query)
      const t0 = Date.now()
      let ok = false
      let error: string | undefined
      try {
        const url = await runtime.getMusicUrl(musicInfo, quality)
        if (typeof url === 'string' && /^https?:/.test(url)) ok = true
        else error = t('health.invalidUrl')
      } catch (err) {
        error = shortError(err)
      }
      const ms = Date.now() - t0
      platformResults[source] = { ok, ms, ...(error ? { error } : {}) }
      urlTotal++
      urlMsSum += ms
      if (ok) urlOkCount++
      else lastUrlError ??= error
    }
    if (urlTotal) {
      result.platforms = platformResults
      result.urlTotal = urlTotal
      result.urlMs = Math.round(urlMsSum / urlTotal)
      result.urlOk = urlOkCount > 0
      if (!result.urlOk) result.urlError = lastUrlError
    }
  } catch (error) {
    result.initError = shortError(error)
  } finally {
    result.initMs = Date.now() - started
    await runtime.dispose('health check').catch(() => {})
  }
  return result
}

export const updateEnabledSourceLogout = async (enabled: boolean): Promise<void> => {
  for (const runtime of runtimes.values()) {
    await runtime.dispose('settings changed').catch(() => {})
  }
  runtimes.clear()
  void enabled
}

export const getRuntimeStatus = (): string =>
  getRuntimeList()
    .map((runtime) => `${runtime.name}: ${runtime.state}${runtime.lastError ? ` (${runtime.lastError})` : ''}`)
    .join('\n')
