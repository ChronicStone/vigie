<script setup lang="ts">
import type { PageCollections } from '@nuxt/content'
import { transformNavigation } from 'docus/app/utils/navigation'

const { seo } = useAppConfig()
useHead({ htmlAttrs: { lang: 'en' }, link: [{ rel: 'preload', href: '/fonts/host-grotesk.woff2', as: 'font', type: 'font/woff2', crossorigin: '' }] })
useSeoMeta({ titleTemplate: seo.titleTemplate, title: seo.title, description: seo.description, ogSiteName: 'Vigie', ogImage: 'https://vigie.chronicstone.dev/og.png', twitterCard: 'summary_large_image' })

const docs: keyof PageCollections = 'docs'
const { data: navigation } = await useAsyncData('navigation', () => queryCollectionNavigation(docs, ['group']), { transform: (data) => transformNavigation(data, false) })
const { data: files } = useLazyAsyncData('search', () => queryCollectionSearchSections(docs), { server: false })
provide('navigation', navigation)
</script>

<template>
  <UApp :toaster="null">
    <a class="skip b first" href="#page">Skip to the page</a>
    <AppHeader />
    <NuxtLayout><NuxtPage /></NuxtLayout>
    <ClientOnly><LazyUContentSearch :files="files" :navigation="navigation ?? []" :color-mode="false" placeholder="Search the documentation" :fuse="{ resultLimit: 24 }"><template #empty="{ searchTerm }">{{ searchTerm ? `Nothing about “${searchTerm}”. Try another word.` : 'Loading the pages' }}</template></LazyUContentSearch></ClientOnly>
  </UApp>
</template>
