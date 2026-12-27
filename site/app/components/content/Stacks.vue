<script setup lang="ts">
import groups from '~/lib/stacks.json'

/** What Vigie connects, by what it sees of an app. The marks are those of Simple Icons (CC0), and Elysia's own. */
</script>

<template>
  <nav class="stacks" aria-label="Your stack">
    <section v-for="{ name, about, stacks } in groups" :key="name">
      <h3>{{ name }}<small>{{ about }}</small></h3>
      <ul><li v-for="{ name: stack, to, size = 24, paths } in stacks" :key="stack"><NuxtLink :to="to"><svg :viewBox="`0 0 ${size} ${size}`" aria-hidden="true"><path v-for="({ d, cut }, nth) in paths" :key="nth" :d="d" :class="{ cut }" /></svg>{{ stack }}</NuxtLink></li></ul>
    </section>
  </nav>
</template>
