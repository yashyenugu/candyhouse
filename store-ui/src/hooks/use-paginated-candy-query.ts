import React from "react";
import { usePaginatedCandyQuery, type CandyFilters } from "@/api/candy";

// The store's candy list: cursor paging that starts over whenever the filters change.
const useFilteredCandies = (filters: CandyFilters) => {
  const key = JSON.stringify(filters);
  const [pages, setPages] = React.useState<{ key: string; cursors: string[] }>({
    key,
    cursors: [],
  });
  // Cursors from other filters are ignored at once, so no request mixes them.
  const cursors = pages.key === key ? pages.cursors : [];

  const query = usePaginatedCandyQuery(cursors[cursors.length - 1], filters);

  return {
    ...query,
    page: cursors.length + 1,
    handleNextPage: () => {
      const next = query.data?.nextCursor;
      if (next) setPages({ key, cursors: [...cursors, next] });
    },
    handlePrevPage: () => setPages({ key, cursors: cursors.slice(0, -1) }),
  };
};

export default useFilteredCandies;
