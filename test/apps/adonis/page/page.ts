document.querySelector("button")!.addEventListener("click", async () => {
  const answer = await fetch("/orders", { method: "POST" });
  const { order } = await answer.json();
  document.querySelector("output")!.textContent = order;
});
