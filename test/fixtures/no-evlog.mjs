/** An app that has no evlog: whoever asks for it breaks. */
import { registerHooks } from 'node:module'

registerHooks({
  resolve(name, context, next) {
    if (name === 'evlog' || name.startsWith('evlog/')) throw new Error(`${context.parentURL} asks for ${name}, and this app has none`)
    return next(name, context)
  },
})
