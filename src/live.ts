/**
 * Live refresh: runs `fn` every `ms` while the tab is visible, immediately when the tab becomes visible again,
 * never overlaps itself, and backs off (up to 2 min) after errors. `fn` decides what is safe to touch —
 * it must never overwrite a form the person is editing.
 */
export interface Live { trigger: () => void; stop: () => void; lastRun: () => number }

export function startLive(fn: () => Promise<void> | void, ms: number): Live {
  let timer: ReturnType<typeof setTimeout> | undefined
  let running = false, stopped = false, fails = 0, last = 0
  const delay = () => Math.min(ms * 2 ** fails, 120_000) + Math.random() * 1500
  const schedule = () => { clearTimeout(timer); if (!stopped) timer = setTimeout(tick, delay()) }
  async function tick() {
    if (stopped) return
    if (document.hidden) { schedule(); return }
    if (running) return
    running = true
    try { await fn(); fails = 0 } catch { fails = Math.min(fails + 1, 3) }
    finally { running = false; last = Date.now(); schedule() }
  }
  const onVisible = () => { if (!document.hidden && Date.now() - last > 5000) { clearTimeout(timer); void tick() } }
  document.addEventListener('visibilitychange', onVisible)
  window.addEventListener('focus', onVisible)
  window.addEventListener('online', onVisible)
  schedule()
  return {
    trigger: () => { clearTimeout(timer); void tick() },
    stop: () => { stopped = true; clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('focus', onVisible); window.removeEventListener('online', onVisible) },
    lastRun: () => last,
  }
}
