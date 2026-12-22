import type { HttpContext } from '@adonisjs/core/http'
import { SunoDecryptorService, SunoDecryptorError } from '#services/suno_decryptor_service'
import { createReadStream } from 'node:fs'
import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { create as contentDisposition } from 'content-disposition'
import { sanitizeFilename } from '#services/filename'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default class DownloadsController {
  private decryptor = new SunoDecryptorService()

  async stream({ request, response }: HttpContext) {
    const clipId = String(request.input('clipId') || '').trim()
    const format = String(request.input('format') || 'mp3').toLowerCase()
    const requestedName = request.input('filename') || clipId

    if (!clipId || !UUID_RE.test(clipId)) {
      return response.badRequest({ error: 'Invalid clipId' })
    }
    if (!['mp3', 'wav'].includes(format)) {
      return response.badRequest({ error: 'format must be mp3 or wav' })
    }

    const requestId = crypto.randomUUID().slice(0, 8)
    const safeName = sanitizeFilename(requestedName)
    const tmpIn = path.join(os.tmpdir(), `suno_${clipId}_${requestId}_in.m4a`)
    const tmpOut = path.join(os.tmpdir(), `suno_${clipId}_${requestId}_out.${format}`)

    try {
      const audioBuffer = await this.decryptor.decryptClipAudio(clipId)
      await fs.writeFile(tmpIn, audioBuffer)

      const ffmpegArgs =
        format === 'mp3'
          ? ['-y', '-v', 'error', '-i', tmpIn, '-c:a', 'libmp3lame', '-b:a', '192k', tmpOut]
          : ['-y', '-v', 'error', '-i', tmpIn, tmpOut]

      await new Promise<void>((resolve, reject) => {
        execFile('ffmpeg', ffmpegArgs, (err) => (err ? reject(err) : resolve()))
      })

      const stat = await fs.stat(tmpOut)
      const mime = format === 'mp3' ? 'audio/mpeg' : 'audio/wav'

      response.header('Content-Type', mime)
      response.header('Content-Length', String(stat.size))
      response.header('Accept-Ranges', 'bytes')
      response.header('Content-Disposition', contentDisposition(`${safeName}.${format}`))

      const stream = createReadStream(tmpOut)
      stream.on('close', () => {
        fs.unlink(tmpIn).catch(() => {})
        fs.unlink(tmpOut).catch(() => {})
      })

      return response.stream(stream)
    } catch (err: any) {
      fs.unlink(tmpIn).catch(() => {})
      fs.unlink(tmpOut).catch(() => {})

      const status = err instanceof SunoDecryptorError ? err.status : 502
      return response.status(status).send({
        error: err?.message || 'Download failed',
      })
    }
  }
}
