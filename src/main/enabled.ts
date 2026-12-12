/**
 * 「同时生效」的脚本解析。
 *
 * 合并 enabledScripts 勾选与 rotationEnabled 开关：
 * - 轮换关闭：生效数截断到 MAX_SCRIPTS（宿主隔离上下文上限）；
 * - 轮换开启：全部勾选都生效，上下文按需加载、LRU 回收。
 */

import { CONFIG_KEYS, MAX_SCRIPTS } from './shared/constants'
import { configuration, console, t } from './shared/hostAPI'

export interface EnabledState {
  /** 实际生效的脚本 id：轮换模式下为全部，否则截断到 MAX_SCRIPTS */
  effective: string[]
  /** 用户勾选的全部脚本 id（不截断） */
  all: string[]
  /** 是否开启 VM 轮换 */
  rotationEnabled: boolean
  /** 因上限被挤掉的个数（轮换模式下恒为 0） */
  overflow: number
}

export const resolveEnabled = async (): Promise<EnabledState> => {
  const [rawEnabled, rawRotation] = await configuration.getConfigs<[string[] | null, boolean]>([
    CONFIG_KEYS.enabled,
    CONFIG_KEYS.rotation,
  ])
  const all: string[] = [...new Set((rawEnabled ?? []).filter((id): id is string => typeof id === 'string'))]
  const rotationEnabled = rawRotation === true

  return {
    effective: rotationEnabled ? all : all.slice(0, MAX_SCRIPTS),
    all,
    rotationEnabled,
    overflow: rotationEnabled ? 0 : Math.max(0, all.length - MAX_SCRIPTS),
  }
}

/**
 * 取链超时设置：设置项可覆盖，非法值回落到默认值，钳制到 [MIN, MAX]。
 */
export const readMethodTimeout = async (): Promise<number> => {
  const [value] = await configuration.getConfigs<[string | number | null]>([CONFIG_KEYS.methodTimeout])
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return 10000
  return Math.min(Math.max(Math.trunc(parsed), 1000), 120000)
}

/**
 * 一键检测关键词设置。
 */
export const readProbeQuery = async (): Promise<string> => {
  const [value] = await configuration.getConfigs<[string | null]>([CONFIG_KEYS.probeQuery])
  return (typeof value === 'string' ? value.trim() : '') || '周杰伦'
}

/** 启动时若历史配置已超限且未开轮换，静默收敛到上限，避免加载第 6 个直接报错 */
export const seedEnabledLimit = async (): Promise<void> => {
  const [rawEnabled] = await configuration.getConfigs<[string[] | null]>([CONFIG_KEYS.enabled])
  const all = rawEnabled ?? []
  if (all.length <= MAX_SCRIPTS) return
  const rotation = (await configuration.getConfigs<[boolean]>([CONFIG_KEYS.rotation]))[0] === true
  if (rotation) return
  await configuration.setConfigs({ [CONFIG_KEYS.enabled]: all.slice(0, MAX_SCRIPTS) })
  console.warn(t('log.trimmedEnabled', { count: all.length - MAX_SCRIPTS, max: MAX_SCRIPTS }) ?? '')
}
