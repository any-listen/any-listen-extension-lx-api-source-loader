import { app, console, crypto, storage, t } from './hostAPI'

type SourceSignal = AbortController['signal']

interface SourceUpdate {
  id: string
  sourceSignal: SourceSignal
  name: string
  log: string
  url?: string
}

const updatesFile = 'source-updates.json'
const pendingUpdates = new Map<string, SourceUpdate>()
const attemptedUpdates = new Set<string>()
let storageQueue = Promise.resolve()
let autoTimer: number | undefined
let autoTask: Promise<void> | undefined
let manualTask: Promise<void> | undefined
let activeDialog: { update: SourceUpdate; controller: AbortController } | undefined

const accessAcknowledged = async <T>(action: (acknowledged: string[]) => T | Promise<T>) => {
  const task = storageQueue.then(async () => {
    const state = (await storage.fileExists(updatesFile))
      ? (JSON.parse(await storage.readFile(updatesFile, 'utf-8')) as { acknowledged?: string[] })
      : {}
    // Legacy files also contain pending notices from previous runs.
    return action(state.acknowledged ?? [])
  })
  storageQueue = task.then(() => {}).catch(() => {})
  return task
}

const showUpdate = async (update: SourceUpdate, automatic: boolean) => {
  const heading = t('isolate.updateAvailable', { name: update.name })
  const { log, url } = update
  const links = log.match(/\(?https?:\/\/[^\s<>"`“”‘’，。！？；：、（）【】《》「」]+/gi)
  const urlInLog = url && links?.some((link) => link === url || link === `(${url})`)
  const message = [heading, log, urlInLog ? undefined : url].filter(Boolean).join('\n\n')
  const controller = new AbortController()
  activeDialog = { update, controller }
  // A modal opened before the renderer is ready may never settle.
  const timeout = automatic
    ? setTimeout(() => {
        controller.abort()
      }, 60_000)
    : undefined
  attemptedUpdates.add(update.id)

  try {
    const result = await app.showMessage(message, {
      type: 'info',
      modal: true,
      textSelect: true,
      buttons: [{ text: t('sourceUpdates.acknowledge') }],
      signal: controller.signal,
    })
    if (result !== 0 || controller.signal.aborted) return false

    await accessAcknowledged(async (acknowledged) => {
      await storage.writeFile(updatesFile, JSON.stringify({ acknowledged: [...acknowledged, update.id] }))
      if (pendingUpdates.get(update.id) === update) pendingUpdates.delete(update.id)
    })
    return true
  } catch (error) {
    if (!controller.signal.aborted) console.error('Failed to show or acknowledge source update:', (error as Error).message)
    return false
  } finally {
    if (timeout !== undefined) clearTimeout(timeout)
    activeDialog = undefined
  }
}

const nextAutomaticUpdate = () => [...pendingUpdates.values()].find(({ id }) => !attemptedUpdates.has(id))

const showAutomaticUpdates = async () => {
  for (;;) {
    const update = nextAutomaticUpdate()
    if (!update || manualTask) return
    await showUpdate(update, true)
  }
}

const scheduleSourceUpdateAlerts = () => {
  if (autoTimer !== undefined || autoTask || manualTask || !nextAutomaticUpdate()) return
  // Allow the desktop renderer time to start before attempting the first modal.
  autoTimer = setTimeout(() => {
    autoTimer = undefined
    autoTask = showAutomaticUpdates().finally(() => {
      autoTask = undefined
      scheduleSourceUpdateAlerts()
    })
  }, 2_000)
}

export const recordSourceUpdate = async (source: LXScriptInfoFull, sourceSignal: SourceSignal, log: string, url?: string) => {
  const id = await crypto.md5(JSON.stringify([source.id, log, url ?? '']))
  await accessAcknowledged((acknowledged) => {
    if (sourceSignal.aborted || acknowledged.includes(id) || pendingUpdates.has(id)) return
    pendingUpdates.set(id, { id, sourceSignal, name: source.name || source.fileName, log, url })
    scheduleSourceUpdateAlerts()
  })
}

export const discardSourceUpdates = (sourceSignal: SourceSignal) => {
  for (const [id, update] of pendingUpdates) {
    if (update.sourceSignal === sourceSignal) pendingUpdates.delete(id)
  }
  if (activeDialog?.update.sourceSignal === sourceSignal) activeDialog.controller.abort()
}

const showManualUpdates = async () => {
  await autoTask
  if (!pendingUpdates.size) {
    await app.showMessage(t('sourceUpdates.empty'), { type: 'info' })
    return
  }
  for (const update of [...pendingUpdates.values()]) {
    if (pendingUpdates.get(update.id) !== update) continue
    if (!(await showUpdate(update, false)) && !update.sourceSignal.aborted) break
  }
}

export const viewSourceUpdates = async () => {
  if (manualTask) return
  if (autoTimer !== undefined) {
    clearTimeout(autoTimer)
    autoTimer = undefined
  }
  manualTask = showManualUpdates().finally(() => {
    manualTask = undefined
    scheduleSourceUpdateAlerts()
  })
  activeDialog?.controller.abort()
  await manualTask
}
