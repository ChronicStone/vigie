<script setup lang="ts">
/** The same step in several stacks. Each child block takes its tab from its file name. The choice is kept for the next pages. */
const slots = useSlots()
const blocks = computed(() => (slots.default?.() ?? []).flatMap((node) => (Array.isArray(node.children) && typeof node.type === 'symbol' ? node.children : [node])).filter((node): node is VNode => typeof node === 'object' && node !== null && 'props' in node && Boolean((node as VNode).props)))
const nameOf = (block: VNode) => String(block.props?.filename ?? block.props?.language ?? '')
const kept = useState('way', () => '')
const chosen = computed(() => Math.max(0, blocks.value.findIndex((block) => nameOf(block) === kept.value)))
onMounted(() => { kept.value ||= localStorage.getItem('way') ?? '' })
function choose(name: string) {
  kept.value = name
  localStorage.setItem('way', name)
}
</script>

<script lang="ts">
import type { VNode } from 'vue'
</script>

<template>
  <div class="ways">
    <div class="tabs" role="tablist"><button v-for="(block, i) in blocks" :key="nameOf(block)" type="button" role="tab" :aria-selected="i === chosen" @click="choose(nameOf(block))">{{ nameOf(block) }}</button></div>
    <component :is="block" v-for="(block, i) in blocks" v-show="i === chosen" :key="i" filename="" />
  </div>
</template>
