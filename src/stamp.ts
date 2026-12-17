import './styles/stamp.css'
import { esc, safeSig, sigHtml } from './ui.ts'
import type { OrderItem } from './types.ts'

export interface StampSource {
  id?: number | null
  regulatory_reg_sig?: string | null; regulatory_reg_by_name?: string | null; regulatory_reg_at?: string | null; regulatory_reg_note?: string | null; regulatory_reg_by?: string | null
  regulatory_imp_sig?: string | null; regulatory_imp_by_name?: string | null; regulatory_imp_at?: string | null; regulatory_imp_note?: string | null; regulatory_imp_by?: string | null
}

/** The purple regulatory stamp (exactly 2.5in x 2in). Pure display: signing controls live on the regulatory page, next to it. */
export function stampHtml(o: StampSource): string {
  const col = (title: string, f: 'reg' | 'imp') => {
    const sig = safeSig(o[`regulatory_${f}_sig`]), by = o[`regulatory_${f}_by`]
    return `<div class="stamp-col"><div class="stamp-t">${title}</div>
      <div class="stamp-sig">${sig ? sigHtml(sig, `PO #${o.id ?? ''} · ${String(o[`regulatory_${f}_at`] || '').slice(0, 10)}`) : '<span class="stamp-ph">pending</span>'}</div>
      <div class="stamp-who">${by ? esc(o[`regulatory_${f}_by_name`] || by) : '&nbsp;'}</div>
      <div class="stamp-at">${o[`regulatory_${f}_at`] ? esc(String(o[`regulatory_${f}_at`]).slice(0, 16)) : '&nbsp;'}</div>
      <div class="stamp-note">${esc(o[`regulatory_${f}_note`] || '')}</div></div>`
  }
  const n = (o.regulatory_reg_by ? 1 : 0) + (o.regulatory_imp_by ? 1 : 0)
  return `<div class="stamp ${n === 2 ? 'done' : ''}" role="img" aria-label="Regulatory circulation stamp, ${n} of 2 seals">
    <div class="stamp-h">GS HEALTH<small>REGULATORY CIRCULATION FOR ORDER PROCESSING</small></div>
    <div class="stamp-cols">${col('Registration Status', 'reg')}${col('Import License Status', 'imp')}</div>
    <div class="stamp-f">${n === 2 ? 'Cleared' : `Awaiting seals ${n}/2`}${o.id ? ` · Order #${o.id}` : ''}</div></div>`
}

export interface NotesSource { status: string; cancel_reason?: string | null; items: OrderItem[] }
const flagged = (items: OrderItem[]) => items.filter(i => i.reg_flag_no).sort((a, b) => (a.reg_flag_no || 0) - (b.reg_flag_no || 0))
/** what the preparer decided about one flagged row (shown to everyone, including Regulatory) */
export function decisionText(o: NotesSource, it: OrderItem): string {
  if (it.resolution === 'eta' && it.resolution_eta_from === it.resolution_eta_to) return 'Ignored by the preparer: proceeding as is (ETA ' + (it.resolution_eta_to || it.eta || '—') + ')'
  if (it.resolution === 'eta') return `ETA changed ${it.resolution_eta_from || '—'} → ${it.resolution_eta_to || it.eta || '—'}`
  if (it.resolution === 'removed') return 'Product removed from the order'
  if (o.status === 'cancelled') return 'Order cancelled by the preparer'
  if (o.status === 'regulatory_returned') return 'Waiting for the preparer'
  return ''
}
/** The red box beside the stamp: one note per flagged product (*1, *2 …) and what became of it. Empty string when nothing is flagged. */
export function regNotesHtml(o: NotesSource): string {
  const rows = flagged(o.items)
  if (!rows.length) return ''
  return `<div class="reg-notes" role="note"><div class="rn-h">Regulatory notes</div>${rows.map(it => {
    const d = decisionText(o, it)
    return `<div class="rn"><b class="rn-no">*${it.reg_flag_no}</b><div><div class="rn-p">${esc(it.product_code || '')}${it.description ? ' · ' + esc(it.description) : ''}</div>
      <div class="rn-t">${esc(it.reg_flag_note || '')}</div>${d ? `<div class="rn-d">${esc(d)}</div>` : ''}</div></div>`
  }).join('')}${o.status === 'cancelled' && o.cancel_reason ? `<div class="rn-c">Cancelled: ${esc(o.cancel_reason)}</div>` : ''}</div>`
}
