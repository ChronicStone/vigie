<script setup lang="ts">
import type { Icon } from '~~/landing/lib/draw'

/** Something that costs a reader an hour when they miss it. `bad` for what loses data or opens a door. */
const { icon = 'message', bad = false } = defineProps<{ icon?: Icon; bad?: boolean }>()
</script>

<template><aside class="heed" :class="{ bad }"><Pixel :name="bad ? 'alert' : icon" /><div><slot mdc-unwrap="p" /></div></aside></template>
