<script setup lang="ts">
import { type Icon, icon, mark } from '~~/landing/lib/draw'

const { name, size = 14.4 } = defineProps<{ name: Icon | 'mark'; size?: number }>()
const drawing = computed(() => (name === 'mark' ? mark(size) : icon(name, size)))
</script>

<template><span class="pixel" aria-hidden="true" v-html="drawing" /></template>
