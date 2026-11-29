import React from "react";

// Cursor pagination can only step forward from where it is, so the cursors of the pages already
// visited are kept to make "previous" work.
const usePagination = () => {
  const [cursors, setCursors] = React.useState<string[]>([]);

  return {
    page: cursors.length + 1,
    // undefined asks for the first page.
    cursor: cursors[cursors.length - 1] as string | undefined,
    handleNextPage: (nextCursor?: string | null) => {
      if (nextCursor) setCursors((visited) => [...visited, nextCursor]);
    },
    handlePrevPage: () => setCursors((visited) => visited.slice(0, -1)),
    reset: () => setCursors([]),
  };
};

export default usePagination;
