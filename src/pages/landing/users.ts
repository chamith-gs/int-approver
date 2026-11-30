import { Api } from '../../api.ts'
import { $, esc, roleLabel } from '../../ui.ts'
import type { Caps, ManagedUser, Role } from '../../types.ts'

let USERS: ManagedUser[] = []
let editing: ManagedUser | null = null
let caps: Caps | null = null

const uMsg = (t: string, k = '') => { $('uMsg').textContent = t; $('uMsg').className = 'msg ' + k }
const input = (id: string) => $<HTMLInputElement>(id)

function renderUsers() {
  const q = input('uSearch').value.trim().toLowerCase()
  const rows = USERS.filter(u => !q || u.emp.includes(q) || (u.name || '').toLowerCase().includes(q))
  $('uList').innerHTML = rows.length ? rows.map(u =>
    `<div class="urow ${editing && editing.emp === u.emp ? 'sel' : ''}" data-emp="${esc(u.emp)}"><b>${esc(u.emp)}</b><span class="n">${esc(u.name)}</span>` +
    `<span class="tag">${esc(roleLabel(u.role))}</span>${u.is_active ? '' : '<span class="tag off">inactive</span>'}</div>`).join('')
    : '<div style="padding:14px;color:var(--muted)">No users</div>'
}
function resetForm() {
  editing = null
  for (const id of ['uEmp', 'uName', 'uEmail', 'uDes', 'uDiv', 'uPw']) input(id).value = ''
  input('uEmp').disabled = false
  $('uRole').innerHTML = (caps?.assignable_roles || []).map(r => `<option value="${r}">${esc(roleLabel(r))}</option>`).join('')
  $('uMode').textContent = 'New user'; $('uMode').classList.remove('edit')
  $('uPwLabel').textContent = 'Temporary password'; $('uSave').textContent = 'Add user'
  $('uActiveWrap').hidden = true; $('uUnlock').hidden = true
  uMsg(''); renderUsers()
}
function pickUser(u: ManagedUser) {
  editing = u
  input('uEmp').value = u.emp; input('uEmp').disabled = true; input('uName').value = u.name || ''
  $<HTMLSelectElement>('uRole').value = u.role
  input('uEmail').value = u.email || ''; input('uDes').value = u.designation || ''; input('uDiv').value = u.division || ''; input('uPw').value = ''
  input('uActive').checked = !!u.is_active
  $('uMode').textContent = 'Editing ' + u.emp; $('uMode').classList.add('edit')
  $('uPwLabel').textContent = 'Reset password (leave blank to keep)'; $('uSave').textContent = 'Save changes'
  $('uActiveWrap').hidden = false; $('uUnlock').hidden = false
  uMsg(''); renderUsers()
}
async function loadUsers() { USERS = await Api.users(); renderUsers() }

export async function openUsers(c: Caps) {
  caps = c
  $('uModal').classList.add('show'); resetForm()
  try { await loadUsers() } catch (e) { uMsg((e as Error).message, 'err') }
}

export function wireUsers() {
  $('uList').addEventListener('click', e => {
    const r = (e.target as HTMLElement).closest<HTMLElement>('.urow'); if (!r) return
    const u = USERS.find(x => x.emp === r.dataset.emp); if (u) pickUser(u)
  })
  $('uSearch').addEventListener('input', renderUsers)
  $('uNew').onclick = resetForm
  $('uClose').onclick = () => $('uModal').classList.remove('show')
  $('uModal').addEventListener('mousedown', e => { if (e.target === $('uModal')) $('uModal').classList.remove('show') })

  // creating or changing a user asks for your password first (handled in api.ts)
  $('uSave').onclick = async () => {
    try {
      const f = { name: input('uName').value, role: $<HTMLSelectElement>('uRole').value as Role, email: input('uEmail').value, designation: input('uDes').value, division: input('uDiv').value }
      if (editing) {
        const p: Record<string, unknown> = { ...f, is_active: input('uActive').checked }
        if (input('uPw').value) p.password = input('uPw').value
        await Api.userPatch(editing.emp, p)
        uMsg('✓ Saved.', 'ok')
      } else {
        await Api.userCreate({ ...f, emp: input('uEmp').value.trim(), password: input('uPw').value })
        uMsg('✓ User created. They must change the temporary password at first sign-in.', 'ok')
      }
      const keep = editing?.emp
      await loadUsers()
      const u = keep ? USERS.find(x => x.emp === keep) : undefined
      if (u) pickUser(u); else { const m = $('uMsg').textContent || ''; resetForm(); uMsg(m, 'ok') }
    } catch (e) { uMsg((e as Error).message, 'err') }
  }
  $('uUnlock').onclick = async () => {
    if (!editing) return
    try { await Api.userPatch(editing.emp, { unlock: true }); uMsg('✓ Unlocked.', 'ok') } catch (e) { uMsg((e as Error).message, 'err') }
  }
}
