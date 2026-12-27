<script setup lang="ts">
import { findPageHeadline } from '@nuxt/content/utils'
import type { ContentNavigationItem } from '@nuxt/content'
import { CodeBlock, SectionTitle, Shot, SubTitle, TextLink, WideTable } from '#components'

definePageMeta({ layout: 'docs' })

// By value, not by name: a built site finds no component from a name alone.
const pieces = { pre: CodeBlock, a: TextLink, table: WideTable, h2: SectionTitle, h3: SubTitle, img: Shot }

const route = useRoute()
const { github } = useAppConfig()
const navigation = inject<Ref<ContentNavigationItem[]>>('navigation')
const [{ data: page }, { data: around }] = await Promise.all([
  useAsyncData(`page:${route.path}`, () => queryCollection('docs').path(route.path).first()),
  useAsyncData(`around:${route.path}`, () => queryCollectionItemSurroundings('docs', route.path)),
])
if (!page.value) throw createError({ statusCode: 404, statusMessage: 'No page here', fatal: true })

const { title, description, stem, extension, body } = page.value
const group = findPageHeadline(navigation?.value, route.path)
const raw = `/raw${route.path}.md`
useSeo({ title, description, type: 'article' })
prerenderRoutes(raw)

type Heading = { id: string; text: string; depth: number; children?: Heading[] }
const headings = computed(() => ((body as { toc?: { links: Heading[] } }).toc?.links ?? []).flatMap((each) => [each, ...(each.children ?? [])]))
const here = ref('')
onMounted(() => {
  const titles = headings.value.map(({ id }) => document.getElementById(id)).filter((each) => each !== null)
  const follow = () => { here.value = titles.findLast((each) => each.getBoundingClientRect().top < 140)?.id ?? titles[0]?.id ?? '' }
  follow()
  addEventListener('scroll', follow, { passive: true })
  onBeforeUnmount(() => removeEventListener('scroll', follow))
})

const copied = ref(false)
async function copyPage() {
  await navigator.clipboard.writeText(await $fetch<string>(raw, { responseType: 'text' }))
  copied.value = true
  setTimeout(() => { copied.value = false }, 1200)
}
</script>

<template>
  <main id="page" class="page">
    <article>
      <header class="title">
        <p>{{ group }}</p>
        <h1>{{ title }}</h1>
        <p class="about">{{ description }}</p>
        <div class="acts">
          <button class="b" type="button" :class="{ done: copied }" @click="copyPage"><Pixel name="file" :size="12.6" />Copy page as Markdown</button>
          <a class="b quiet" :href="raw" target="_blank">View it</a>
        </div>
      </header>
      <ContentRenderer v-if="page" class="text" :value="page" :prose="false" :components="pieces" />
    </article>
    <nav class="around" aria-label="Before and after">
      <NuxtLink v-if="around?.[0]" :to="around[0].path"><small>Before</small>{{ around[0].title }}</NuxtLink><span v-else />
      <NuxtLink v-if="around?.[1]" :to="around[1].path"><small>Next</small>{{ around[1].title }}</NuxtLink><span v-else />
    </nav>
    <footer><span>Vigie, MIT licensed</span><a :href="`${github.url}/edit/${github.branch}/${github.rootDir}/content/${stem}.${extension}`">Edit this page</a></footer>
  </main>
  <nav v-if="headings.length > 1" class="toc" aria-label="On this page">
    <p>On this page</p>
    <ul><li v-for="{ id, text, depth } in headings" :key="id" :class="{ deep: depth > 2 }"><a :href="`#${id}`" :aria-current="here === id ? 'true' : undefined">{{ text }}</a></li></ul>
  </nav>
</template>
