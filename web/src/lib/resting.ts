import { useEffect, useState } from "react";

/** The value once the hand rests: what is dragged or typed is asked once, not at each step. */
export function useResting<T>(value: T, ms: number): T {
  const [rested, setRested] = useState(value);
  useEffect(() => {
    if (Object.is(value, rested)) return;
    const later = setTimeout(() => setRested(value), ms);
    return () => clearTimeout(later);
  }, [value, rested, ms]);
  return rested;
}
