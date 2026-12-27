<script setup lang="ts">
const { tabs, here } = useDocs()
const route = useRoute()
const menu = useState('menu', () => false)
/** On a phone another tab is looked into without leaving the page. */
const looked = ref<string>()
watch([menu, () => route.path], () => { looked.value = undefined })
const shown = computed(() => tabs.value.find(({ path }) => path === looked.value) ?? here.value)
const linksOf = (pages: { title: string; path: string }[]) => pages.map(({ title, path }) => ({ to: path, text: title, here: route.path === path }))

// The page you are on is always in sight in the list.
const list = useTemplateRef('list')
const reveal = () => nextTick(() => list.value?.querySelector('[aria-current=page]')?.scrollIntoView({ block: 'nearest' }))
onMounted(reveal)
watch(() => route.path, reveal)
// Under an open menu the page stays where it is.
watchEffect(() => { if (import.meta.client) document.documentElement.toggleAttribute('data-menu', menu.value) })
</script>

<template>
  <div class="sheet">
    <nav id="pages" ref="list" class="pages" :class="{ open: menu }" aria-label="Pages">
      <div class="tabs"><button v-for="tab in tabs" :key="tab.path" type="button" :aria-current="tab === shown ? 'true' : undefined" @click="looked = tab.path">{{ tab.title }}</button></div>
      <PageLinks v-for="group in shown?.groups" :key="group.title" :title="group.title" :links="linksOf(group.pages)" />
    </nav>
    <slot />
  </div>
</template>

