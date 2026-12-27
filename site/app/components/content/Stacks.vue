<script setup lang="ts">
import stacks from '~/lib/stacks.json'

/** Each stack with its page: the way into Frameworks. The marks are those of Simple Icons (CC0). */
</script>

<template><nav class="stacks" aria-label="Your stack"><NuxtLink v-for="{ name, about, to, path } in stacks" :key="name" :to="to"><svg viewBox="0 0 24 24" aria-hidden="true"><path :d="path" /></svg>{{ name }}<small>{{ about }}</small></NuxtLink></nav></template>
