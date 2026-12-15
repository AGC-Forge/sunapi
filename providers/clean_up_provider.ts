import type { ApplicationService } from '@adonisjs/core/types'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const MAX_AGE_MS = 60 * 60 * 1000 // 1 jam
const INTERVAL_MS = 10 * 60 * 1000 // 10 menit

export default class CleanUpProvider {
  private timer: NodeJS.Timeout | null = null

  constructor(protected app: ApplicationService) {}

  /**
   * Register bindings to the container
   */
  register() {}

  /**
   * The container bindings have booted
   */
  async boot() {}

  /**
   * The application has been booted
   */
  async start() {
    await this.cleanup()

    // Jadwalkan pembersihan berkala
    this.timer = setInterval(() => {
      this.cleanup().catch((err) => {
        console.error('[CleanupProvider] Gagal membersihkan /tmp:', err)
      })
    }, INTERVAL_MS)

    // Jangan menahan proses tetap hidup hanya karena interval
    this.timer.unref?.()
  }

  /**
   * The process has been started
   */
  async ready() {}

  /**
   * Preparing to shutdown the app
   */
  async shutdown() {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  private async cleanup() {
    const tmpDir = os.tmpdir()
    let files: string[]
    try {
      files = await fs.readdir(tmpDir)
    } catch {
      return
    }

    const now = Date.now()
    let removed = 0

    for (const file of files) {
      if (!file.startsWith('suno_')) continue
      const fullPath = path.join(tmpDir, file)

      try {
        const stat = await fs.stat(fullPath)
        if (!stat.isFile()) continue
        if (now - stat.mtimeMs > MAX_AGE_MS) {
          await fs.unlink(fullPath)
          removed++
        }
      } catch {
        // File mungkin sudah dihapus oleh request lain; abaikan
      }
    }

    if (removed > 0) {
      console.log(`[CleanupProvider] Membersihkan ${removed} file sementara suno_* di ${tmpDir}`)
    }
  }
}
