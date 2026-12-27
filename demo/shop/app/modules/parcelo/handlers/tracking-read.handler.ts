// @ts-nocheck: a piece of the made-up shop, so its errors and its queries have lines to show.














export const trackingRead = task('parcelo.tracking.read', { every: '5m' }, async ({ db, parcelo }) => {
  /* What is on its way, the oldest first. */
  const shipments = await db
    .select('id', 'tracking_number')

    .from('shipment')
    .whereNull('delivered_at')
    .orderBy('shipped_at')
    .limit(200)

  const states = await parcelo.track(shipments.map((one) => one.tracking_number))
  for (const state of states) {
    if (!state.deliveredAt) continue
    await db.update('shipment', { delivered_at: state.deliveredAt }).where('tracking_number', state.number)
  }
})
