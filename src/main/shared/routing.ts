/**
 * 平台级路由纯逻辑（不依赖宿主 API，便于单测）。
 *
 * 三份配置共同决定某个平台的候选源顺序：
 * 1. 全局源顺序：`enabledScripts` 的勾选顺序；
 * 2. 平台优先级：每个平台一个字符串（如 `源A,源B`），留空表示按全局顺序；
 * 3. 每源平台开关：`源A:kw,tx|源B:wy`，未出现的源启用其声明的全部平台。
 *
 * 源标识支持：名称、文件名、脚本 id、1-based 序号（与设置页列表顺序一致）。
 */

import { PLATFORMS, type Platform } from './constants'

const PLATFORM_ALIASES: Record<string, Platform> = {
  kw: 'kw',
  酷我: 'kw',
  酷我音乐: 'kw',
  kg: 'kg',
  酷狗: 'kg',
  酷狗音乐: 'kg',
  tx: 'tx',
  企鹅: 'tx',
  qq: 'tx',
  qq音乐: 'tx',
  qqmusic: 'tx',
  wy: 'wy',
  网易: 'wy',
  网易云: 'wy',
  网易云音乐: 'wy',
  netease: 'wy',
  mg: 'mg',
  咪咕: 'mg',
  咪咕音乐: 'mg',
}

export interface ScriptEntry {
  id: string
  name: string
  fileName: string
  sources: Record<string, string[]>
}

export interface RoutePlan {
  /** 每个平台按优先级排好的候选源 id */
  platforms: Record<string, string[]>
  /** 每个源被显式指定的平台（未显式配置则不出现在此表） */
  scriptPlatforms: Record<string, Platform[]>
}

const splitTokens = (raw: string): string[] => raw.split(/[,，;；\s]+/).map((s) => s.trim()).filter(Boolean)

export const normalizePlatform = (token: string): Platform | null => {
  const trimmed = token.trim()
  return PLATFORM_ALIASES[trimmed.toLowerCase()] ?? PLATFORM_ALIASES[trimmed] ?? null
}

export const parsePlatformList = (raw: string): Platform[] => {
  const result: Platform[] = []
  for (const token of splitTokens(raw)) {
    const platform = normalizePlatform(token)
    if (platform && !result.includes(platform)) result.push(platform)
  }
  return result
}

/** 解析 `源A:kw,tx|源B:wy`；条目间用 | 或换行分隔 */
export const parseScriptPlatforms = (
  raw: string
): Array<{ token: string; platforms: Platform[] }> => {
  const entries: Array<{ token: string; platforms: Platform[] }> = []
  for (const item of raw.split(/[|\r\n]+/)) {
    const match = /^([^:：]+)[:：](.*)$/.exec(item.trim())
    if (!match) continue
    const token = match[1]!.trim()
    if (!token) continue
    entries.push({ token, platforms: parsePlatformList(match[2]!) })
  }
  return entries
}

/** 把源标识（名称 / 文件名 / id / 1-based 序号）解析成具体脚本 */
export const resolveScriptToken = (token: string, scripts: ScriptEntry[]): ScriptEntry | null => {
  const key = token.trim()
  if (!key) return null
  if (/^\d+$/.test(key)) {
    const index = Number(key) - 1
    return scripts[index] ?? null
  }
  const lower = key.toLowerCase()
  return (
    scripts.find((script) => script.id === key) ??
    scripts.find((script) => script.name === key) ??
    scripts.find((script) => script.fileName === key) ??
    scripts.find((script) => script.name.toLowerCase() === lower) ??
    scripts.find((script) => script.fileName.toLowerCase() === lower) ??
    null
  )
}

/**
 * 构建每个平台的候选源顺序。
 * @param scripts 全部已导入脚本（顺序与设置页一致，供序号匹配）
 * @param enabledIds 已启用的脚本 id（勾选顺序 = 全局优先级）
 * @param platformPriority 每个平台的优先级字符串
 * @param scriptPlatformsRaw 每源平台开关的原始字符串
 */
export const buildRoutePlan = (
  scripts: ScriptEntry[],
  enabledIds: string[],
  platformPriority: Partial<Record<Platform, string>>,
  scriptPlatformsRaw: string
): RoutePlan => {
  const enabledSet = new Set(enabledIds)
  const byId = new Map(scripts.map((script) => [script.id, script]))

  const scriptPlatforms: Record<string, Platform[]> = {}
  for (const entry of parseScriptPlatforms(scriptPlatformsRaw)) {
    const script = resolveScriptToken(entry.token, scripts)
    if (script) scriptPlatforms[script.id] = entry.platforms
  }

  /** 该源是否可在此平台使用：已启用、脚本声明支持、且没有被平台开关排除 */
  const usable = (id: string, platform: Platform): boolean => {
    if (!enabledSet.has(id)) return false
    const script = byId.get(id)
    if (!script?.sources?.[platform]?.length) return false
    const allowed = scriptPlatforms[id]
    if (allowed && allowed.length && !allowed.includes(platform)) return false
    return true
  }

  const platforms: Record<string, string[]> = {}
  for (const platform of PLATFORMS) {
    const raw = platformPriority[platform]
    if (raw && raw.trim()) {
      const order: string[] = []
      for (const token of splitTokens(raw)) {
        const script = resolveScriptToken(token, scripts)
        if (!script || order.includes(script.id)) continue
        if (!usable(script.id, platform)) continue
        order.push(script.id)
      }
      platforms[platform] = order
    } else {
      // 未配置该平台优先级：按全局勾选顺序
      platforms[platform] = enabledIds.filter((id) => usable(id, platform))
    }
  }

  return { platforms, scriptPlatforms }
}

/** 某脚本是否启用某平台（未显式配置则视为启用） */
export const isPlatformEnabled = (plan: RoutePlan, scriptId: string, platform: string): boolean => {
  const allowed = plan.scriptPlatforms[scriptId]
  return !allowed || !allowed.length || (allowed as string[]).includes(platform)
}
