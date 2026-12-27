<script setup lang="ts">
/** On a phone each row becomes a small list, so a cell says which column it is from. */
const table = useTemplateRef('table')
onMounted(() => {
  const names = [...(table.value?.querySelectorAll('th') ?? [])].map((each) => each.textContent ?? '')
  // With two columns the second one explains the first: no label is needed.
  if (names.length > 2) for (const row of table.value?.querySelectorAll('tbody tr') ?? []) [...row.children].forEach((cell, i) => cell.setAttribute('data-label', names[i] ?? ''))
})
</script>

<template><div class="table"><table ref="table"><slot /></table></div></template>
