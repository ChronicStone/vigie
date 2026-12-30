export default defineEventHandler((event) => {
  const customerId = getCookie(event, "customer");
  if (customerId) customer.set({ customerId });
});
