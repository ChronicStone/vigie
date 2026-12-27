<script setup lang="ts">
import type { NuxtError } from '#app'
import type { PageCollections } from '@nuxt/content'
import { transformNavigation } from 'docus/app/utils/navigation'
import { LAMP, TOWER, solid } from '~~/landing/scene/sprites'

const { error } = defineProps<{ error: NuxtError }>()
const lost = computed(() => error.statusCode === 404)
const title = computed(() => (lost.value ? 'Nothing at this address' : 'This page did not load'))
useHead({ htmlAttrs: { lang: 'en' } })
useSeoMeta({ title: () => `${title.value} · Vigie`, robots: 'noindex' })

const docs: keyof PageCollections = 'docs'
const { data: navigation } = await useAsyncData('navigation', () => queryCollectionNavigation(docs, ['group']), { transform: (data) => transformNavigation(data, false) })
const { data: files } = useLazyAsyncData('search', () => queryCollectionSearchSections(docs), { server: false })
provide('navigation', navigation)
const { open: searching } = useContentSearch()

// The lamp looks over the water, and nothing is there.
const WIDE = 150, HIGH = 62, TURN = 0.3, HALF = 0.17, lamp = { x: WIDE - 27 + LAMP.x, y: 12 + LAMP.y }
const beam = Array.from({ length: Math.floor((WIDE - 34) / 2) * Math.floor(HIGH / 2) }, (_, i) => {
  const columns = Math.floor((WIDE - 34) / 2), x = (i % columns) * 2 + 1, y = Math.floor(i / columns) * 2 + 1
  const across = lamp.x - x, off = Math.abs(Math.atan2(y - lamp.y, across) - TURN) / HALF
  const size = off < 1 ? 1.25 * (1 - off ** 2) * (1 - across / (WIDE * 0.95)) : 0
  return size > 0.12 ? `M${(x - size / 2).toFixed(2)} ${(y - size / 2).toFixed(2)}h${size.toFixed(2)}v${size.toFixed(2)}h-${size.toFixed(2)}z` : ''
}).join('')
</script>

<template>
  <UApp :toaster="null">
    <AppHeader />
    <main id="page" class="lost">
      <div>
        <h1>{{ title }}</h1>
        <p>{{ lost ? 'Pages moved with version 2. Search for yours, or start from the beginning.' : 'Load it again. If it stays like this, the rest of the documentation still works.' }}</p>
        <div class="acts"><button class="b first" type="button" @click="searching = true">Search</button><a class="b" href="/docs/start/quickstart">Quickstart</a></div>
      </div>
      <svg class="px" :viewBox="`0 0 ${WIDE} ${HIGH}`" aria-hidden="true">
        <path class="far" :d="`M0 49.4h${WIDE}v.2H0z`" />
        <path class="light" :d="beam" />
        <g :transform="`translate(${WIDE - 27} 12)`"><path class="stone" :d="solid(TOWER, '#')" /><path class="band" :d="solid(TOWER, 'o')" /><path class="rock" :d="solid(TOWER, 'r')" /><path class="light" :d="solid(TOWER, 'O')" /></g>
      </svg>
    </main>
    <ClientOnly><LazyUContentSearch :files="files" :navigation="navigation ?? []" :color-mode="false" placeholder="Search the documentation" :fuse="{ resultLimit: 24 }"><template #empty="{ searchTerm }">{{ searchTerm ? `Nothing about “${searchTerm}”. Try another word.` : 'Loading the pages' }}</template></LazyUContentSearch></ClientOnly>
  </UApp>
</template>
