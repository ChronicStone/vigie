<script setup lang="ts">
import type { NuxtError } from '#app'
import type { PageCollections } from '@nuxt/content'
import { transformNavigation } from 'docus/app/utils/navigation'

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
/** Drawn with the landing, when the site is built (landing/world/lost.ts). */
const picture = (name: string) => `/landing/${name}.svg`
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
      <img class="night" :src="picture('lost')" width="1160" height="560" alt=""><img class="noon" :src="picture('lost-day')" width="1160" height="560" alt="">
    </main>
    <ClientOnly><LazyUContentSearch :files="files" :navigation="navigation ?? []" :color-mode="false" placeholder="Search the documentation" :fuse="{ resultLimit: 24 }"><template #empty="{ searchTerm }">{{ searchTerm ? `Nothing about “${searchTerm}”. Try another word.` : 'Loading the pages' }}</template></LazyUContentSearch></ClientOnly>
  </UApp>
</template>
