import { configuration, crypto, storage, t } from './hostAPI'

const INFO_NAMES = {
  name: 24,
  description: 36,
  author: 56,
  homepage: 1024,
  version: 36,
} as const
type INFO_NAMES_Type = typeof INFO_NAMES
const matchInfo = (scriptInfo: string) => {
  const infoArr = scriptInfo.split(/\r?\n/)
  const rxp = /^\s?\*\s?@(\w+)\s(.+)$/
  const infos: Partial<Record<keyof typeof INFO_NAMES, string>> = {}
  for (const info of infoArr) {
    const result = rxp.exec(info)
    if (!result) continue
    const key = result[1] as keyof typeof INFO_NAMES
    if (INFO_NAMES[key] == null) continue
    infos[key] = result[2].trim()
  }

  for (const [key, len] of Object.entries(INFO_NAMES) as Array<
    { [K in keyof INFO_NAMES_Type]: [K, INFO_NAMES_Type[K]] }[keyof INFO_NAMES_Type]
  >) {
    infos[key] ||= ''
    if (infos[key] == null) infos[key] = ''
    else if (infos[key].length > len) infos[key] = `${infos[key].substring(0, len)}...`
  }

  return infos as Record<keyof typeof INFO_NAMES, string>
}
const parseScriptInfo = (script: string) => {
  const result = /^\/\*[\S|\s]+?\*\//.exec(script)
  if (!result) throw new Error(t('error.parseScriptInfoFailed'))

  const scriptInfo = matchInfo(result[0])
  return scriptInfo
}

const parseScript = async (fileName: string, scriptRaw: string): Promise<LXScriptInfoFull> => {
  const scriptInfo = parseScriptInfo(scriptRaw)
  const md5 = await crypto.md5(scriptRaw.trim())
  scriptInfo.name ||= fileName
  const desc = `${scriptInfo.version ? `${scriptInfo.version.startsWith('v') ? '' : 'v'}${scriptInfo.version}` : ''}${scriptInfo.author ? `@${scriptInfo.author}` : ''}`
  const baseDesc = `${desc ? `[${desc}]` : ''}${scriptInfo.description ? ` ${scriptInfo.description}` : ''}`.trim()
  const apiInfo: LXScriptInfoFull = {
    id: md5,
    ...scriptInfo,
    allowShowUpdateAlert: true,
    fileName,
    baseDesc,
    fileDesc: baseDesc,
  }
  return apiInfo
}

const SCRIPTS_DIR = 'scripts'

/** 读取单个脚本元信息 */
export const getScriptInfo = async (id: string): Promise<LXScriptInfoFull | null> => {
  if (!id) return null
  const infos = (await configuration.getConfigs<[LXScriptInfoFull[]]>(['importedScriptSources']))[0] ?? []
  return infos.find((info) => info.id === id) ?? null
}

/** 读取全部脚本元信息 */
export const getAllScriptInfos = async (): Promise<LXScriptInfoFull[]> => {
  return (await configuration.getConfigs<[LXScriptInfoFull[]]>(['importedScriptSources']))[0] ?? []
}

export const addScript = async (fileName: string, scriptRaw: string, srcUrl?: string) => {
  const apiInfo = await parseScript(fileName, scriptRaw)
  if (srcUrl) apiInfo.srcUrl = srcUrl
  const infos = (await configuration.getConfigs<[LXScriptInfoFull[]]>(['importedScriptSources']))[0] ?? []
  const targetInfo = infos.find((info) => info.id === apiInfo.id)
  if (targetInfo) throw new Error(t('error.duplicateScript', { fileName, name: targetInfo.name }))
  infos.push(apiInfo)
  await storage.writeFile(`${SCRIPTS_DIR}/${apiInfo.id}`, scriptRaw)
  await configuration.setConfigs({ importedScriptSources: infos })
}

/** 保存脚本声明的能力（源/音质），供轮换模式下未加载时的取链路由 */
export const updateScriptSources = async (id: string, sources: Record<string, string[]>) => {
  const infos = (await configuration.getConfigs<[LXScriptInfoFull[]]>(['importedScriptSources']))[0] ?? []
  const target = infos.find((info) => info.id === id)
  if (!target) return
  if (JSON.stringify(target.sources ?? {}) === JSON.stringify(sources)) return
  target.sources = sources
  await configuration.setConfigs({ importedScriptSources: infos })
}

/** 平台代号 → i18n 名称键 */
const PLATFORM_LABEL_KEY: Record<string, string> = {
  kw: 'kwName',
  kg: 'kgName',
  tx: 'txName',
  wy: 'wyName',
  mg: 'mgName',
}

/** 测速信息写回 fileDesc（以 baseDesc 为基础重建，避免重复叠加） */
const buildDesc = (info: LXScriptInfoFull): string => {
  const parts: string[] = []
  const health = info.health
  if (health?.initOk != null) {
    if (health.initOk) {
      parts.push(t('health.initOk', { ms: health.initMs ?? 0, count: health.initCount ?? 0 }))
    } else {
      parts.push(t('health.initFail', { error: health.initError ?? '' }))
    }
  }
  // 按平台分别展示取链结果
  const platforms = health?.platforms ?? {}
  for (const [platform, item] of Object.entries(platforms)) {
    const labelKey = PLATFORM_LABEL_KEY[platform]
    const label = labelKey ? t(labelKey) : platform
    parts.push(
      item.ok
        ? t('health.platformOk', { platform: label, ms: item.ms })
        : t('health.platformFail', { platform: label, error: item.error ?? t('health.unknownReason') })
    )
  }
  // 没拿到平台明细但存在汇总值时（旧数据/被动统计），退回整体展示
  if (!Object.keys(platforms).length && health?.urlTotal != null && health.urlTotal > 0) {
    parts.push(
      health.urlOk
        ? t('health.urlOk', { ms: health.urlMs ?? 0, total: health.urlTotal })
        : t('health.urlFail', { total: health.urlTotal, error: health.urlError ?? t('health.unknownReason') })
    )
  }
  return [info.baseDesc ?? info.fileDesc, parts.join(' · ')].filter(Boolean).join(' · ')
}

/** 批量写回测速结果 */
export const updateScriptHealth = async (patches: Record<string, Partial<LXScriptHealth>>) => {
  const infos = (await configuration.getConfigs<[LXScriptInfoFull[]]>(['importedScriptSources']))[0] ?? []
  let changed = false
  for (const info of infos) {
    const patch = patches[info.id]
    if (!patch) continue
    info.health = { ...(info.health ?? {}), ...patch, at: Date.now() }
    info.fileDesc = buildDesc(info)
    changed = true
  }
  if (changed) await configuration.setConfigs({ importedScriptSources: infos })
}
export const removeScript = async (id: string) => {
  const infos = (await configuration.getConfigs<[LXScriptInfoFull[]]>(['importedScriptSources']))[0] ?? []
  const index = infos.findIndex((info) => info.id === id)
  if (index === -1) return
  const [removedInfo] = infos.splice(index, 1)
  await storage.removeFile(`${SCRIPTS_DIR}/${removedInfo.id}`).catch(() => {})
  await configuration.setConfigs({ importedScriptSources: infos })
}

export const getScript = async (id: string) => {
  return storage.readFile(`${SCRIPTS_DIR}/${id}`, 'utf-8')
}

export const checkFiles = async (infos: LXScriptInfoFull[]) => {
  const files = await storage.listFiles(SCRIPTS_DIR).catch(() => [] as string[])
  const ids = infos.map((info) => info.id)
  const removedFiles = files.filter((f) => !ids.includes(f))
  for (const file of removedFiles) {
    await storage.removeFile(`${SCRIPTS_DIR}/${file}`).catch(() => {})
  }
}

// export const setAllowShowUpdateAlert = (id: string, enable: boolean) => {
//   const targetApi = userApis?.find((api) => api.id == id)
//   if (!targetApi) return
//   targetApi.allowShowUpdateAlert = enable
//   saveData()
// }
