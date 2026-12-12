/**
 * 定时自动更新：对带有 srcUrl 的远程源按设置间隔重新拉取，
 * 内容变化时更新脚本文件与元信息，并让运行时重新加载。
 *
 * 间隔由设置项 updateIntervalHours 控制（0=关闭）。
 * 用 lastAutoUpdate 时间戳持久化上次检查时间，避免每次启动都立即检查。
 */

import { disposeAll, syncRuntimes } from './isolate'
import { CONFIG_KEYS } from './shared/constants'
import { configuration, console, crypto, request, storage } from './shared/hostAPI'
import { getAllScriptInfos } from './shared/lxSourceManage'

const HOUR_MS = 60 * 60 * 1000

const shortError = (error: unknown): string => {
  const message = error instanceof Error ? error.message : String(error)
  return message.split('\n')[0]!.slice(0, 120)
}

/** 读取更新间隔（小时），0 表示关闭 */
const readIntervalHours = async (): Promise<number> => {
  const [value] = await configuration.getConfigs<[string | number | null]>([CONFIG_KEYS.updateInterval])
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

/** 更新单个远程源，返回是否发生变化 */
const refreshScript = async (info: LXScriptInfoFull): Promise<boolean> => {
  const url = info.srcUrl!
  const response = await request<string>(url, { timeout: 20_000 })
  if (typeof response.body !== 'string' || !response.body.trim()) {
    throw new Error('Empty response')
  }
  const raw = response.body
  const newId = await crypto.md5(raw.trim())
  if (newId === info.id) return false

  // 内容变了：保留 id（enabledScripts / health 都按 id 索引），更新文件与元信息
  await storage.writeFile(`scripts/${info.id}`, raw)
  const infos = await getAllScriptInfos()
  const target = infos.find((item) => item.id === info.id)
  if (target) {
    const versionMatch = /^\s?\*\s?@version\s(.+)$/m.exec(raw)
    const descMatch = /^\s?\*\s?@description\s(.+)$/m.exec(raw)
    if (versionMatch) target.version = versionMatch[1]!.trim()
    if (descMatch) target.description = descMatch[1]!.trim()
    const desc = `${target.version ? `[v${target.version.replace(/^v/, '')}]` : ''}${target.author ? `@${target.author}` : ''}`
    target.baseDesc = `${desc ? `[${desc}]` : ''}${target.description ? ` ${target.description}` : ''}`.trim()
    await configuration.setConfigs({ importedScriptSources: infos })
  }
  return true
}

/** 执行一次更新检查 */
export const runUpdateCheck = async (): Promise<{ checked: number; updated: number }> => {
  const infos = await getAllScriptInfos()
  const remote = infos.filter((info) => info.srcUrl && /^https?:\/\//.test(info.srcUrl))
  if (!remote.length) return { checked: 0, updated: 0 }

  console.log(`[lx] auto update: checking ${remote.length} remote source(s)`)
  let updated = 0
  let changed = false
  for (const info of remote) {
    try {
      if (await refreshScript(info)) {
        updated++
        changed = true
        console.log(`[lx] auto update: ${info.name || info.fileName} updated`)
      }
    } catch (error) {
      console.error(`[lx] auto update failed for ${info.name || info.fileName}: ${shortError(error)}`)
    }
  }

  if (changed) {
    // 释放全部上下文后重建，确保加载到更新后的脚本
    await disposeAll('auto update')
    await syncRuntimes()
  }
  return { checked: remote.length, updated }
}

/** 启动定时任务：按间隔检查，启动时若已过期则立即检查一次 */
export const installAutoUpdate = async (): Promise<void> => {
  const intervalHours = await readIntervalHours()
  if (intervalHours <= 0) return

  const intervalMs = intervalHours * HOUR_MS
  const [lastRaw] = await configuration.getConfigs<[number | null]>(['lastAutoUpdate'])
  const now = Date.now()
  const last = typeof lastRaw === 'number' ? lastRaw : 0
  if (now - last >= intervalMs) {
    void runUpdateCheck()
      .then(() => configuration.setConfigs({ lastAutoUpdate: now }))
      .catch((error: unknown) => console.error(`[lx] auto update check failed: ${shortError(error)}`))
  }

  setInterval(() => {
    void (async () => {
      const hours = await readIntervalHours()
      if (hours <= 0) return
      await runUpdateCheck().catch((error: unknown) =>
        console.error(`[lx] auto update tick failed: ${shortError(error)}`)
      )
      await configuration.setConfigs({ lastAutoUpdate: Date.now() })
    })()
  }, intervalMs)
}
