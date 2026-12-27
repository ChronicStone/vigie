<script setup lang="ts">
const { open: searching } = useContentSearch()
const mode = useColorMode()
const menu = useState('menu', () => false)
watch(() => useRoute().path, () => { menu.value = false })
const turn = () => { mode.preference = mode.value === 'dark' ? 'light' : 'dark' }
</script>

<template>
  <header class="bar">
    <div class="bar-in">
      <!-- "/" is a page of its own, outside of Nuxt: a plain link. -->
      <a class="logo" href="/"><Pixel name="mark" :size="22" />Vigie</a>
      <button class="search" type="button" @click="searching = true"><Pixel name="find" :size="12.6" /><span>Search</span><kbd>⌘K</kbd></button>
      <nav aria-label="Vigie">
        <a href="https://github.com/ChronicStone/vigie">GitHub</a>
        <button class="b quiet icon" type="button" aria-label="Dark or light" @click="turn"><svg class="px" width="14.4" height="14.4" viewBox="0 0 9 9" aria-hidden="true"><path fill="currentColor" d="M3 0h3v1H3zM1 1h2v1H1zM0 3h1v3H0zM1 2h1v1H1zM1 6h1v1H1zM2 7h1v1H2zM3 8h3v1H3zM5 1h2v1h1v1h1v3H8v1H7v1H5z" /></svg></button>
        <button class="b quiet icon menu" type="button" :aria-expanded="menu" aria-controls="pages" :aria-label="menu ? 'Close the pages' : 'Open the pages'" @click="menu = !menu"><Pixel :name="menu ? 'file' : 'logs'" /></button>
      </nav>
    </div>
  </header>
</template>
