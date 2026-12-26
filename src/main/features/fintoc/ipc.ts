import { api } from '../../api'
import * as fintoc from './service'

export function registerFintocIpc(): void {
  api('fintoc:status', () => fintoc.getStatus())
  api('fintoc:saveKey', (k) => fintoc.saveKey(k))
  api('fintoc:links', (force) => fintoc.listLinks(force))
  api('fintoc:alerts', (days) => fintoc.listAlerts(days))
  api('fintoc:setLinkToken', (linkId, token) => fintoc.setLinkToken(linkId, token))
  api('fintoc:setHolderName', (rut, name) => fintoc.setHolderName(rut, name))
  api('fintoc:syncHolderNames', () => fintoc.syncHolderNames())
  api('fintoc:linkDetail', (linkId) => fintoc.linkDetail(linkId))
  api('fintoc:refresh', (linkId) => fintoc.refreshLink(linkId))
  api('fintoc:movements', (q) => fintoc.listMovements(q))
}
