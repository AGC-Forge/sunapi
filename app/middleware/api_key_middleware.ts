import type { HttpContext } from '@adonisjs/core/http'
import env from '#start/env'

export default class ApiKeyMiddleware {
  async handle({ request, response }: HttpContext, next: () => Promise<void>) {
    const key = request.header('x-api-key')
    if (!key || key !== env.get('API_KEY').release()) {
      return response.unauthorized({ error: 'Invalid API key' })
    }
    await next()
  }
}
