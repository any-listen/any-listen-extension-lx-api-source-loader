/**
 * 启用数量上限的执行器。
 *
 * 宿主设置页里 configCheckboxMultiple 的灰化依赖清单里的静态 max，
 * 无法随「VM 轮换」开关动态变化，因此列表不灰化；勾选超限时由扩展
 * 回滚该次配置变更并弹提示。
 *
 * 时序注意：宿主是先写配置、再广播 onConfigChanged，所以这里做的是
 * 「事后纠偏」而不是拦截；回滚自身会再触发一次配置事件，用 applying 屏蔽。
 */

import { resolveEnabled } from './enabled'
import { CONFIG_KEYS, MAX_SCRIPTS } from './shared/constants'
import { app, configuration, console, t } from './shared/hostAPI'
import { planEnabledLimit } from './shared/limit'

/** 上一次被接受的生效集合，用来判断本次新增的是谁 */
let accepted: string[] = []
let applying = false

/**
 * 校验当前配置；超限时回滚并提示。
 * @param options.silent 静默模式：只回滚不弹窗（用于启动时收敛历史超限配置）
 * @returns 是否发生了回滚
 */
export const enforceEnabledLimit = async (options: { silent?: boolean } = {}): Promise<boolean> => {
  if (applying) return false

  const state = await resolveEnabled()
  if (state.rotationEnabled || state.all.length <= MAX_SCRIPTS) {
    accepted = state.all
    return false
  }

  const plan = planEnabledLimit({ all: state.all, accepted, max: MAX_SCRIPTS })
  if (!plan) {
    accepted = state.all
    return false
  }

  applying = true
  try {
    await configuration.setConfigs({ [CONFIG_KEYS.enabled]: plan.keep })
  } catch (error) {
    console.error(`[lx-source-loader] limit rollback failed: ${(error as Error).message}`)
  } finally {
    applying = false
  }
  accepted = plan.keep

  console.warn(`[lx-source-loader] rejected ${plan.dropped.length} source(s) beyond limit ${MAX_SCRIPTS}: ${plan.dropped.join(', ')}`)
  if (!options.silent) {
    void app.showMessage(t('message.sourceLimitReached', { max: MAX_SCRIPTS }), {
      type: 'warning',
      detail: t('message.sourceLimitHint', { max: MAX_SCRIPTS }),
    })
  }
  return true
}

/** 记录启动时的合法集合、注册配置变更监听 */
export const installEnabledLimit = async (): Promise<void> => {
  const state = await resolveEnabled().catch(() => null)
  accepted = state ? state.effective : []

  // 历史配置可能已超限：启动时静默收敛，不打扰用户
  await enforceEnabledLimit({ silent: true }).catch((error: unknown) => {
    console.error(`[lx-source-loader] limit check failed: ${(error as Error).message}`)
  })

  configuration.onConfigChanged((keys) => {
    if (!keys.includes(CONFIG_KEYS.enabled) && !keys.includes(CONFIG_KEYS.rotation)) return
    void enforceEnabledLimit().catch((error: unknown) => {
      console.error(`[lx-source-loader] limit check failed: ${(error as Error).message}`)
    })
  })
}
