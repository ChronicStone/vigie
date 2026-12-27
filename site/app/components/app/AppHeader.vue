<script setup lang="ts">
const { open: searching } = useContentSearch()
const mode = useColorMode()
const route = useRoute()
const { github } = useAppConfig()
const { tabs, here } = useDocs()
const menu = useState('menu', () => false)
watch(() => route.path, () => { menu.value = false })
const turn = () => { mode.preference = mode.value === 'dark' ? 'light' : 'dark' }
</script>

<template>
  <header class="bar">
    <div class="bar-in">
      <!-- "/" is a page of its own, outside of Nuxt: a plain link. -->
      <a class="logo" href="/"><Pixel name="mark" :size="22" />Vigie</a>
      <nav class="tabs" aria-label="Documentation"><NuxtLink v-for="tab in tabs" :key="tab.path" :to="firstOf(tab)" :aria-current="tab === here ? 'true' : undefined">{{ tab.title }}</NuxtLink></nav>
      <div class="tools">
        <button class="search" type="button" aria-label="Search" @click="searching = true"><Pixel name="find" :size="12.6" /><span>Search</span><kbd>⌘K</kbd></button>
        <button class="tool" type="button" aria-label="Dark or light" @click="turn"><svg class="px" width="16" height="16" viewBox="0 0 9 9" aria-hidden="true"><path fill="currentColor" d="M3 0h3v1H3zM1 1h2v1H1zM0 3h1v3H0zM1 2h1v1H1zM1 6h1v1H1zM2 7h1v1H2zM3 8h3v1H3zM5 1h2v1h1v1h1v3H8v1H7v1H5z" /></svg></button>
        <a class="tool" :href="github.url" aria-label="GitHub"><svg width="18" height="18" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" /></svg></a>
        <button class="tool menu" type="button" :aria-expanded="menu" aria-controls="pages" :aria-label="menu ? 'Close the menu' : 'Open the menu'" @click="menu = !menu"><svg class="px" width="18" height="18" viewBox="0 0 9 9" aria-hidden="true"><path fill="currentColor" :d="menu ? 'M1 1h1v1H1zM2 2h1v1H2zM3 3h1v1H3zM4 4h1v1H4zM5 5h1v1H5zM6 6h1v1H6zM7 7h1v1H7zM7 1h1v1H7zM6 2h1v1H6zM5 3h1v1H5zM3 5h1v1H3zM2 6h1v1H2zM1 7h1v1H1z' : 'M0 1h9v1H0zM0 4h9v1H0zM0 7h9v1H0z'" /></svg></button>
      </div>
    </div>
  </header>
</template>
