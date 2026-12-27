import { defineCollection, defineContentConfig, z } from '@nuxt/content'

export default defineContentConfig({
  // `group`: the name over its lines in the menu. Pages of one group follow each other.
  collections: { docs: defineCollection({ type: 'page', source: { include: 'docs/**', prefix: '/docs' }, schema: z.object({ group: z.string() }) }) },
})
