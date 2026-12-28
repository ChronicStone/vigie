<script setup lang="ts">
/** A list of links on one rail, with the one you are at marked on it: the menu, and what is on the page. */
defineProps<{ title: string; links: { to: string; text: string; here: boolean }[] }>()
</script>

<template>
  <div class="links">
    <p>{{ title }}</p>
    <ul><li v-for="{ to, text, here } in links" :key="to"><NuxtLink :to="to" :aria-current="here ? (to.startsWith('#') ? 'true' : 'page') : undefined">{{ text }}</NuxtLink></li></ul>
  </div>
</template>
