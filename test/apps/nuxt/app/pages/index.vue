<script setup lang="ts">
const order = ref("");
async function pay() {
  order.value = (await $fetch("/api/orders", { method: "POST" })).order;
}
</script>

<template>
  <button @click="pay">Pay</button>
  <output>{{ order }}</output>
</template>
