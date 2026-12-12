import { app, console, crypto, storage, t } from './hostAPI'

type SourceSignal = AbortController['signal']
type UpdateResult = 'unconfirmed' | 'acknowledged' | 'saveFailed'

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

const queueStorage = async (action: () => Promise<void>) => {
  const task = storageQueue.then(action)
  storageQueue = task.catch(() => {})
  return task
}

const readAcknowledged = async (): Promise<{ ids: Set<string>; damagedContent?: string }> => {
  const ids = new Set<string>()
  // Let I/O errors propagate so a failed read can never authorize a write.
  if (!(await storage.fileExists(updatesFile))) return { ids }
  const content = await storage.readFile(updatesFile, 'utf-8')
  let state: unknown
  try {
    state = JSON.parse(content)
  } catch {
    console.warn('Invalid JSON in', updatesFile)
    return { ids, damagedContent: content }
  }

  if (state && typeof state === 'object' && !Array.isArray(state)) {
    // Ignore pending notices from older versions, even when no IDs were saved.
    if (!('acknowledged' in state) && 'pending' in state && Array.isArray(state.pending)) return { ids }
    if ('acknowledged' in state && Array.isArray(state.acknowledged)) {
      let damaged = false
      for (const id of state.acknowledged) {
        if (typeof id === 'string' && /^[a-f0-9]{32}$/i.test(id)) ids.add(id.toLowerCase())
        else damaged = true
      }
      if (!damaged) return { ids }
    }
  }
  console.warn('Invalid source update read history in', updatesFile)
  return { ids, damagedContent: content }
}

const acknowledgeUpdate = async (update: SourceUpdate) => {
  const { ids, damagedContent } = await readAcknowledged()
  if (damagedContent !== undefined) {
    try {
      await storage.writeFile(`${updatesFile}.corrupt.bak`, damagedContent)
    } catch (error) {
      console.warn('Failed to back up damaged source update history:', error)
    }
  }
  ids.add(update.id)
  await storage.writeFile(updatesFile, JSON.stringify({ acknowledged: [...ids] }))
  if (pendingUpdates.get(update.id) === update) pendingUpdates.delete(update.id)
}

const showUpdate = async (update: SourceUpdate, automatic: boolean): Promise<UpdateResult> => {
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
    if (result !== 0 || controller.signal.aborted) return 'unconfirmed'
  } catch (error) {
    if (!controller.signal.aborted) console.error('Failed to show source update:', (error as Error).message)
    return 'unconfirmed'
  } finally {
    if (timeout !== undefined) clearTimeout(timeout)
    activeDialog = undefined
  }

  try {
    await queueStorage(async () => acknowledgeUpdate(update))
    return 'acknowledged'
  } catch (error) {
    console.error('Failed to save source update read history:', error)
    void app.showMessage(t('sourceUpdates.saveFailed'), { type: 'error', modal: false }).catch((err: unknown) => {
      console.error('Failed to show source update save error:', err)
    })
    return 'saveFailed'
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
  const id = (await crypto.md5(JSON.stringify([source.id, log, url ?? '']))).toLowerCase()
  await queueStorage(async () => {
    const history = await readAcknowledged().catch((error: unknown) => {
      console.warn('Failed to read source update history:', error)
    })
    if (sourceSignal.aborted || history?.ids.has(id) || pendingUpdates.has(id)) return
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
    const result = await showUpdate(update, false)
    if (result === 'unconfirmed' && !update.sourceSignal.aborted) break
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
