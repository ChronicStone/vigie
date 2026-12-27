<script setup lang="ts">
import type { ContentNavigationItem } from '@nuxt/content'

const navigation = inject<Ref<ContentNavigationItem[]>>('navigation')
const route = useRoute()
const menu = useState('menu', () => false)
const ICONS = { try: 'run', connect: 'provider', run: 'service', secure: 'person', define: 'file', operate: 'traces', agents: 'agent', reference: 'settings', upgrade: 'release' } as const
const iconOf = (path: string) => ICONS[path.split('/')[2] as keyof typeof ICONS] ?? 'file'
const holds = (group: ContentNavigationItem) => route.path.startsWith(`${group.path}/`)

// The page you are on is always in sight in the list.
const list = useTemplateRef('list')
const reveal = () => nextTick(() => list.value?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }))
onMounted(reveal)
watch(() => route.path, reveal)
</script>

<template>
  <div class="sheet">
    <nav id="pages" ref="list" class="pages" :class="{ open: menu }" aria-label="Pages">
      <details v-for="group in navigation" :key="group.path" :open="holds(group)">
        <summary><Pixel :name="iconOf(group.path)" />{{ group.title }}</summary>
        <ul>
          <li v-for="page in group.children" :key="page.path"><NuxtLink :to="page.path" :aria-current="route.path === page.path ? 'page' : undefined">{{ page.title }}</NuxtLink></li>
        </ul>
      </details>
    </nav>
    <slot />
  </div>
</template>
