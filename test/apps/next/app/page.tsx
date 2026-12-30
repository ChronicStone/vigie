"use client";

import { useState } from "react";

export default function Shop() {
  const [order, setOrder] = useState("");
  async function pay() {
    const answer = await fetch("/api/orders", { method: "POST" });
    setOrder((await answer.json()).order);
  }
  return (
    <>
      <button onClick={pay}>Pay</button>
      <output>{order}</output>
    </>
  );
}
