export function sanitizeFilename(name: string | null | undefined): string {
  return (
    (name || 'suno_song')
      .replace(/[/\\?%*:|"<>]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100) || 'suno_song'
  )
}
