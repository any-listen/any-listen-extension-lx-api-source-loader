/**
 * 启用数量上限的纯逻辑（不依赖宿主 API，便于单独测试）。
 *
 * LX 加载器只有一个启用列表 enabledScripts，比订阅版简单：
 * 超限时的回滚保留「上次已接受、本次仍勾选」的那批，只剔除本次新增且超限的，
 * 这样勾第 6 个时被拒的是第 6 个，而不是把老的踢掉。
 */

export interface LimitPlanInput {
  /** 本次全部已勾选的脚本 id（按生效优先级排序） */
  all: string[]
  /** 上一次被接受（合法）的集合，用于判断谁是新增的 */
  accepted: string[]
  /** 允许同时生效的数量 */
  max: number
}

export interface LimitPlan {
  keep: string[]
  dropped: string[]
}

/**
 * 计算回滚方案。
 * @returns null 表示无需干预（未超限或 max 非法）
 */
export const planEnabledLimit = (input: LimitPlanInput): LimitPlan | null => {
  const { all, accepted, max } = input
  if (!Number.isFinite(max) || max <= 0) return null

  const unique = [...new Set(all)]
  if (unique.length <= max) return null

  const allSet = new Set(unique)
  const keep: string[] = []
  const keepSet = new Set<string>()

  // 1) 先保留上次已接受、这次仍勾选的（保持原顺序）
  for (const id of accepted) {
    if (keep.length >= max) break
    if (!allSet.has(id) || keepSet.has(id)) continue
    keepSet.add(id)
    keep.push(id)
  }
  // 2) 名额没用完时按勾选顺序补齐（例如首次就选了 6 个）
  for (const id of unique) {
    if (keep.length >= max) break
    if (keepSet.has(id)) continue
    keepSet.add(id)
    keep.push(id)
  }

  const dropped = unique.filter((id) => !keepSet.has(id))
  return { keep, dropped }
}
