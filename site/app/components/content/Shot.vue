<script setup lang="ts">
import sizes from '~/lib/screens.json'

/**
 * A picture of the real application on the demo shop. `/screens/jobs.webp` is the part the page talks about, `jobs-phone` the same on a phone
 * and `jobs-whole` the screen it comes from, each with a `-light` one for the day. All six are taken by one script.
 */
const { src, alt = '' } = defineProps<{ src: string; alt?: string; title?: string }>()
const name = computed(() => src.replace(/^.*\/|\.\w+$/g, ''))
const size = computed(() => (sizes as Record<string, { crop: number[]; phone: number[] }>)[name.value])
const of = (part: '' | '-phone' | '-whole', day: boolean) => `/screens/${name.value}${part}${day ? '-light' : ''}.webp`
const themes = [{ day: false, class: 'night' }, { day: true, class: 'day' }]

const open = ref(false)
const whole = useTemplateRef<HTMLDialogElement>('whole')
async function show(event: MouseEvent) {
  if (event.metaKey || event.ctrlKey || event.shiftKey) return
  event.preventDefault()
  open.value = true
  await nextTick()
  whole.value?.showModal()
  // On a phone the screen is wider than the glass: it opens past the menu, on the page itself.
  whole.value?.scrollTo(whole.value.scrollWidth * 0.152, 0)
}
</script>

<template>
  <span class="shot"><a :href="of('-whole', false)" :aria-label="`${alt}. Show the whole screen`" @click="show"><picture v-for="one in themes" :key="one.class" :class="one.class"><source media="(max-width: 640px)" :srcset="of('-phone', one.day)" :width="size?.phone[0]" :height="size?.phone[1]"><img :src="of('', one.day)" :alt="alt" :width="size?.crop[0]" :height="size?.crop[1]" loading="lazy"></picture></a></span>
  <Teleport v-if="open" to="body">
    <dialog ref="whole" class="whole" aria-label="The whole screen" @close="open = false" @click="whole?.close()"><img v-for="one in themes" :key="one.class" :class="one.class" :src="of('-whole', one.day)" :alt="alt" width="1440" height="900" loading="lazy"></dialog>
  </Teleport>
</template>
