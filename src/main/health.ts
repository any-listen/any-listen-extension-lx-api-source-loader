/**
 * 一键测速：逐个临时加载脚本，测初始化 + 用配置的音乐 ID 实际取链，
 * 记录成功与否和耗时，写回每个源的 fileDesc。
 *
 * 检测期间挂起自动同步并释放全部上下文，避免打爆宿主 5 个隔离上下文上限。
 */

import { CONFIG_KEYS, HEALTH_CONCURRENCY, PROBE_IDS } from './shared/constants'
import { app, configuration, console, t } from './shared/hostAPI'
import { getAllScriptInfos, updateScriptHealth } from './shared/lxSourceManage'
import { disposeAll, probeScript, withSyncSuspended } from './isolate'
import { readProbeQuery } from './enabled'

export interface HealthItem {
  info: LXScriptInfoFull
  health: LXScriptHealth
}

export interface HealthSummary {
  total: number
  initOk: number
  urlOk: number
  durationMs: number
  items: HealthItem[]
}

/** 读取用户为各源配置的测速音乐 ID（未填则用默认值） */
const readProbeIds = async (): Promise<Record<string, string>> => {
  const keys = Object.values(PROBE_IDS).map((item) => item.key)
  const values = await configuration.getConfigs<Array<string | null>>(keys)
  const result: Record<string, string> = {}
  for (const [source, item] of Object.entries(PROBE_IDS)) {
    const index = keys.indexOf(item.key)
    const value = typeof values[index] === 'string' ? values[index]!.trim() : ''
    result[source] = value || item.defaultId
  }
  return result
}

/** 检测全部已导入脚本 */
export const checkAllSources = async (): Promise<HealthSummary> => {
  const [infos, probeIds, query] = await Promise.all([
    getAllScriptInfos(),
    readProbeIds(),
    readProbeQuery(),
  ])
  const startedAt = Date.now()
  const results = new Map<string, LXScriptHealth>()

  if (infos.length) {
    await withSyncSuspended(async () => {
      await disposeAll('health check')
      let cursor = 0
      const runners = Array.from({ length: Math.min(HEALTH_CONCURRENCY, infos.length) }, async () => {
        for (;;) {
          const index = cursor++
          if (index >= infos.length) return
          const info = infos[index]!
          results.set(info.id, await probeScript(info, probeIds, query))
        }
      })
      await Promise.all(runners)
    })
    const patches: Record<string, Partial<LXScriptHealth>> = {}
    for (const [id, health] of results) patches[id] = health
    await updateScriptHealth(patches)
  }

  const items: HealthItem[] = infos.map((info) => ({
    info,
    health: results.get(info.id) ?? {
      initOk: false,
      initMs: 0,
      initError: t('health.unknownReason'),
    },
  }))

  return {
    total: items.length,
    initOk: items.filter((item) => item.health.initOk).length,
    urlOk: items.filter((item) => item.health.urlOk).length,
    durationMs: Date.now() - startedAt,
    items,
  }
}

/** 汇总成一段可读文本（命令结果弹窗用） */
export const formatHealthSummary = (summary: HealthSummary): string => {
  if (!summary.total) return t('health.empty')
  const lines = summary.items.map(({ info, health }) => {
    const name = info.name || info.fileName || info.id
    const init = health.initOk
      ? t('health.initOk', { ms: health.initMs ?? 0, count: health.initCount ?? 0 })
      : t('health.initFail', { error: health.initError ?? t('health.unknownReason') })
    const url =
      health.urlTotal != null && health.urlTotal > 0
        ? health.urlOk
          ? t('health.urlOk', { ms: health.urlMs ?? 0, total: health.urlTotal })
          : t('health.urlFail', { total: health.urlTotal, error: health.urlError ?? '' })
        : t('health.urlSkipped')
    return `${name}: ${init} · ${url}`
  })
  return [
    t('health.summaryHeader', {
      total: summary.total,
      initOk: summary.initOk,
      urlOk: summary.urlOk,
      seconds: (summary.durationMs / 1000).toFixed(1),
    }),
    '',
    ...lines,
  ].join('\n')
}

/** 供命令调用：执行检测并弹窗展示结果 */
export const runCheckSources = async (): Promise<void> => {
  const infos = await getAllScriptInfos()
  if (!infos.length) {
    void app.showMessage(t('message.noSources'), { type: 'info' })
    return
  }
  console.log(`[lx] health check start: ${infos.length} source(s)`)
  const summary = await checkAllSources()
  console.log(`[lx] health check done: init ${summary.initOk}/${summary.total}, ${summary.durationMs}ms`)
  void app.showMessage(t('message.checkDone'), {
    type: 'info',
    detail: formatHealthSummary(summary),
    textSelect: true,
  })
}
