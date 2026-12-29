import { useState } from "react";

/** The first of a list, for what opens by itself. It stays the same while one reads, whatever comes above it, and another place begins with its own. */
export function useFirst(place: string, first: string | undefined) {
  const [held, hold] = useState<{ place: string; id: string }>();
  const id = held?.place === place ? held.id : undefined;
  if (id === undefined && first !== undefined) hold({ place, id: first });
  return id;
}
