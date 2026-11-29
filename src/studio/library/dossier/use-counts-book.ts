import { useEffect, useState } from "react";
import type { CountsBook } from "@/src/chess/opening-book-counts-format";
import { loadCountsBook } from "@/src/lib/opening-book-counts";

export function useCountsBook(): CountsBook | null {
  const [book, setBook] = useState<CountsBook | null>(null);
  useEffect(() => {
    let active = true;
    void loadCountsBook().then((loaded) => {
      if (active && loaded) {
        setBook(loaded);
      }
    });
    return () => {
      active = false;
    };
  }, []);
  return book;
}
