<script setup lang="ts">
import { CodeBlock, SectionTitle, Shot, Steps, SubTitle, TextLink, WideTable } from '#components'

definePageMeta({ layout: 'docs' })

// By value, not by name: a built site finds no component from a name alone.
const pieces = { pre: CodeBlock, a: TextLink, table: WideTable, h2: SectionTitle, h3: SubTitle, img: Shot, steps: Steps }

const route = useRoute()
const { github } = useAppConfig()
const [{ data: page }, { data: around }] = await Promise.all([
  useAsyncData(`page:${route.path}`, () => queryCollection('docs').path(route.path).first()),
  useAsyncData(`around:${route.path}`, () => queryCollectionItemSurroundings('docs', route.path)),
])
if (!page.value) throw createError({ statusCode: 404, statusMessage: 'No page here', fatal: true })

const { title, description, stem, extension, body } = page.value
const raw = `/raw${route.path}.md`
useSeo({ title, description, type: 'article' })
prerenderRoutes(raw)

type Heading = { id: string; text: string; depth: number; children?: Heading[] }
const headings = computed(() => ((body as { toc?: { links: Heading[] } }).toc?.links ?? []).flatMap((each) => [each, ...(each.children ?? [])]))
const here = ref('')
const links = computed(() => headings.value.filter(({ depth }) => depth === 2).map(({ id, text }) => ({ to: `#${id}`, text, here: here.value === id })))
onMounted(() => {
  const titles = headings.value.filter(({ depth }) => depth === 2).map(({ id }) => document.getElementById(id)).filter((each) => each !== null)
  const atEnd = () => scrollY > 0 && scrollY + innerHeight >= document.documentElement.scrollHeight - 4
  const follow = () => { here.value = (atEnd() ? titles.at(-1) : titles.findLast((each) => each.getBoundingClientRect().top < 140))?.id ?? titles[0]?.id ?? '' }
  follow()
  addEventListener('scroll', follow, { passive: true })
  onBeforeUnmount(() => removeEventListener('scroll', follow))
})

const edit = `${github.url}/edit/${github.branch}/${github.rootDir}/content/${stem}.${extension}`
const copied = ref(false)
async function copyPage() {
  await navigator.clipboard.writeText(await $fetch<string>(raw, { responseType: 'text' }))
  copied.value = true
  setTimeout(() => { copied.value = false }, 1200)
}
</script>

<template>
  <details v-if="links.length > 1" class="jump">
    <summary>On this page <b>{{ links.find((each) => each.here)?.text ?? links[0]!.text }}</b><svg class="px" width="12" height="12" viewBox="0 0 9 9" aria-hidden="true"><path fill="currentColor" d="M1 3h1v1H1zM2 4h1v1H2zM3 5h1v1H3zM4 6h1v1H4zM5 5h1v1H5zM6 4h1v1H6zM7 3h1v1H7z" /></svg></summary>
    <ul @click="($event.currentTarget as HTMLElement).closest('details')!.open = false"><li v-for="{ to, text } in links" :key="to"><a :href="to">{{ text }}</a></li></ul>
  </details>
  <main id="page" class="page">
    <article>
      <header class="title">
        <h1>{{ title }}</h1>
        <p>{{ description }}</p>
      </header>
      <ContentRenderer v-if="page" class="text" :value="page" :prose="false" :components="pieces" />
    </article>
    <nav class="around" aria-label="Before and after">
      <NuxtLink v-if="around?.[0]" :to="around[0].path"><small>Before</small>{{ around[0].title }}</NuxtLink><span v-else />
      <NuxtLink v-if="around?.[1]" :to="around[1].path"><small>Next</small>{{ around[1].title }}</NuxtLink><span v-else />
    </nav>
  </main>
  <aside class="toc">
    <nav v-if="links.length > 1" aria-label="On this page"><PageLinks title="On this page" :links="links" /></nav>
    <div class="acts">
      <button type="button" @click="copyPage">{{ copied ? 'Copied' : 'Copy as Markdown' }}</button>
      <a :href="edit">Edit on GitHub</a>
    </div>
  </aside>
</template>
