import type { ContentNavigationItem } from '@nuxt/content'

export type Page = { title: string; path: string; group: string }
export type Tab = { title: string; path: string; groups: { title: string; pages: Page[] }[] }

/** The tabs of the header, and under each its pages by group. `here`: the tab of this page. */
export function useDocs() {
  const navigation = inject<Ref<ContentNavigationItem[] | undefined>>('navigation')
  const route = useRoute()
  const tabs = computed(() => (navigation?.value ?? []).map(({ title, path, children = [] }): Tab => ({
    title, path,
    groups: [...Map.groupBy(children as Page[], ({ group }) => group)].map(([name, pages]) => ({ title: name, pages })),
  })))
  const here = computed(() => tabs.value.find(({ path }) => route.path.startsWith(`${path}/`)))
  return { tabs, here }
}
/** The tab leads to its first page. */
export const firstOf = ({ groups }: Tab) => groups[0]!.pages[0]!.path
