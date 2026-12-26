import { api } from '../../api'
import { loadStore, saveStore, sendRequest } from './service'

export function registerApiClientIpc(): void {
  api('apiclient:load', () => loadStore())
  api('apiclient:save', (s) => saveStore(s))
  api('apiclient:send', (req, vars) => sendRequest(req, vars))
}
