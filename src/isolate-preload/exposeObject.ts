import { setupEnv } from './setupEnv'
import { setEnabledSourceLogout } from './utils'

let handler: (musicInfo: any, type: string) => Promise<string>

export const setMusicUrlHandler = (_handler: (musicInfo: any, type: string) => Promise<string>) => {
  handler = _handler
}
export const exposeObject: IPCIsolateObject = {
  async getMusicUrl(musicInfo, type) {
    // console.log('getMusicUrl', musicInfo, type)
    if (!handler) {
      throw new Error('Handler not set')
    }
    return handler(musicInfo, type)
  },
  async setupEnv(info, rawScript, env) {
    setupEnv(info, rawScript, env)
  },
  async setEnabledSourceLogout(enabled) {
    setEnabledSourceLogout(enabled)
  },
}
