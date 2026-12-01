import './styles/stamp.css'
import { esc, safeSig } from './ui.ts'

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
      <div class="stamp-sig">${sig ? `<img src="${sig}" alt="seal signature">` : '<span class="stamp-ph">pending</span>'}</div>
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
