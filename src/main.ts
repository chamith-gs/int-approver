// src/main.ts
import './style.css'
import { getToken } from './api'

const app = document.querySelector<HTMLDivElement>('#app')!
app.innerHTML = `
  <div style="padding:24px;font-family:Inter,sans-serif">
    <h1>Int Approver</h1>
    <p>Token present: <strong>${getToken() ? 'yes' : 'no'}</strong></p>
  </div>
`