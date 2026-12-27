<script setup lang="ts">
import { read } from '../../../landing/lib/read'

const { code = '', language, filename } = defineProps<{ code?: string; language?: string; filename?: string; highlights?: number[]; meta?: string }>()
const copied = ref(false)
async function copy() {
  await navigator.clipboard.writeText(code.replace(/\n$/, ''))
  copied.value = true
  setTimeout(() => { copied.value = false }, 1000)
}
</script>

<template>
  <figure class="block" :class="{ named: filename }" :data-language="language">
    <figcaption v-if="filename"><Pixel name="file" :size="12.6" /><span v-html="read(filename)" /></figcaption>
    <pre class="shiki" tabindex="0"><slot /></pre>
    <button class="b icon" type="button" :class="{ done: copied }" :aria-label="copied ? 'Copied' : 'Copy'" @click="copy"><svg class="copy" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 5.500V2.500h8v8h-3M2.500 5.500h8v8h-8z" /></svg></button>
  </figure>
</template>
