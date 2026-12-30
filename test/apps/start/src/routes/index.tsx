import { createFileRoute } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { setResponseStatus } from "@tanstack/react-start/server";
import { useState } from "react";
import { checkout } from "../events";
import { logger } from "../logger";
import { parcels } from "../parcels";

const pay = createServerFn({ method: "POST" }).handler(async () => {
  const order = crypto.randomUUID();
  checkout.paid.emit({ order, total: 42 });
  await parcels.add("ship", { order });
  logger.info("an order is taken", { order });
  setResponseStatus(201);
  return { order };
});

export const Route = createFileRoute("/")({ component: Shop });

function Shop() {
  const [order, setOrder] = useState("");
  return (
    <>
      <button onClick={async () => setOrder((await pay()).order)}>Pay</button>
      <output>{order}</output>
    </>
  );
}
