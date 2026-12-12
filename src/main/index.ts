import { installAutoUpdate } from './autoUpdate'
import { initCommand } from './command'
import { resolveEnabled, seedEnabledLimit } from './enabled'
import { getRuntimeStatus, syncRuntimes, updateEnabledSourceLogout } from './isolate'
import { initOnlineResource } from './onlineResource'
import { installEnabledLimit } from './limit'
import { app, configuration, console, t } from './shared/hostAPI'
import { CONFIG_KEYS } from './shared/constants'
import { checkFiles, getAllScriptInfos } from './shared/lxSourceManage'

void initOnlineResource()

const initScripts = async () => {
  const infos = await getAllScriptInfos()
  void checkFiles(infos)

  // 启动时先静默收敛历史超限配置，再安装纠偏监听、对齐运行时
  await seedEnabledLimit()
  await installEnabledLimit()
  await syncRuntimes()

  const state = await resolveEnabled()
  console.log(
    `[lx] ready: ${state.effective.length}/${state.all.length} source(s) active` +
      (state.rotationEnabled ? ' (rotation on)' : '')
  )

  configuration.onConfigChanged(async (keys, newConfig) => {
    if (keys.includes(CONFIG_KEYS.enabled) || keys.includes(CONFIG_KEYS.rotation)) {
      await syncRuntimes()
    }
    if (keys.includes(CONFIG_KEYS.sourceLogout)) {
      await updateEnabledSourceLogout((newConfig[CONFIG_KEYS.sourceLogout] as boolean) || false)
      await syncRuntimes()
    }
  })
}

initScripts().catch((error) => {
  console.error(t('error.initScriptsFailed', { message: (error as Error).message }))
})

initCommand().catch((error) => {
  console.error(`Failed to initialize commands: ${(error as Error).message}`)
})

installAutoUpdate().catch((error) => {
  console.error(`Failed to initialize auto update: ${(error as Error).message}`)
})

/** 状态查询（供后续绑定命令使用） */
export const describeStatus = async (): Promise<void> => {
  const state = await resolveEnabled()
  const lines = [
    t('status.enabled', { effective: state.effective.length, total: state.all.length }),
    state.rotationEnabled ? t('status.rotationOn') : t('status.rotationOff'),
    '',
    getRuntimeStatus() || t('status.noRuntime'),
  ]
  void app.showMessage(t('status.title'), {
    type: 'info',
    detail: lines.join('\n'),
    textSelect: true,
  })
}
