import { initCommand } from './command'
import { runScript, scripts, updateEnabledSourceLogout } from './isolate'
import { initOnlineResource } from './onlineResource'
import { app, configuration, console, t } from './shared/hostAPI'
import { checkFiles, getScript } from './shared/lxSourceManage'

void initOnlineResource()

const syncScripts = async (initial: boolean, updateLogging: boolean) => {
  const [config, importedInfos, enabledSourceLogout = false] = await configuration.getConfigs<
    [string[], LXScriptInfoFull[], boolean]
  >(['enabledScripts', 'importedScriptSources', 'enabledSourceLogout'])
  const infos = importedInfos ?? []
  if (initial) void checkFiles(infos)
  const infoMap = new Map(infos.map((info) => [info.id, info]))
  const enabledIds = new Set(config ?? [])
  const disabledScripts = scripts.filter(({ id }) => !enabledIds.has(id) || !infoMap.has(id))
  await Promise.all(disabledScripts.map(async (script) => script.destroy().catch(() => {})))
  if (updateLogging) await updateEnabledSourceLogout(enabledSourceLogout ?? false)

  for (const id of enabledIds) {
    if (scripts.some((script) => script.id === id)) continue
    const info = infoMap.get(id)
    if (!info) {
      console.error(`No script info found for id ${id}`)
      continue
    }
    try {
      const script = await getScript(info.id)
      await runScript(info.id, info, script, enabledSourceLogout ?? false)
    } catch (error) {
      console.error(t('error.loadScriptFailed', { name: info.name || info.id, message: (error as Error).message }))
      void app.showMessage(t('error.loadScriptFailed', { name: info.name || info.id, message: (error as Error).message }), {
        type: 'error',
      })
    }
  }
}

let scriptSync = Promise.resolve()
const queueScriptSync = async (initial: boolean, updateLogging: boolean) => {
  scriptSync = scriptSync
    .then(async () => syncScripts(initial, updateLogging))
    .catch((error: Error) => {
      console.error(t('error.initScriptsFailed', { message: error.message }))
    })
  await scriptSync
}

configuration.onConfigChanged(async (keys) => {
  const updateLogging = keys.includes('enabledSourceLogout')
  if (updateLogging || keys.includes('enabledScripts') || keys.includes('importedScriptSources')) {
    await queueScriptSync(false, updateLogging)
  }
})
void queueScriptSync(true, false)

initCommand().catch((error) => {
  console.error(`Failed to initialize commands: ${(error as Error).message}`)
})
