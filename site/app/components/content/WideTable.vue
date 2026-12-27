<script setup lang="ts">
/** Its cells are named, and its shape chosen, when the page is read: modules/reading.ts. */
defineOptions({ inheritAttrs: false })
</script>

<template><div class="table" :class="$attrs.class"><table><slot /></table></div></template>
