import React from "react";
import type { ParsedUrlQuery } from "querystring";

import { Box, SimpleGrid, GridItem, Skeleton, Center } from "@chakra-ui/react";
import { NextPageWithLayout } from "../_app";
import BaseLayout from "@/layouts/base-layout";
import CandyCard from "@/components/candy-card";
import { fakeCandy } from "@/utils/fake";
import { useRouter } from "next/router";
import Seo from "@/components/shared/seo";
import CandyFilterControls from "@/components/candy-filters";
import useFilteredCandies from "@/hooks/use-paginated-candy-query";
import { type CandyFilters } from "@/api/candy";
import Pagination from "@/components/shared/pagination";

// Filters live in the address bar, so a search can be bookmarked and shared.
const filtersFrom = (query: ParsedUrlQuery): CandyFilters => {
  const text = (name: string) =>
    typeof query[name] === "string" ? (query[name] as string) : undefined;
  const amount = (name: string) => {
    const value = Number(text(name) ?? "");
    return text(name) && value >= 0 ? value : undefined;
  };
  return {
    q: text("q")?.slice(0, 100) || undefined,
    minPrice: amount("minPrice"),
    maxPrice: amount("maxPrice"),
    inStockOnly: text("inStockOnly") === "true" || undefined,
  };
};

const Store: NextPageWithLayout = () => {
  const router = useRouter();
  const filters = React.useMemo(
    () => filtersFrom(router.query),
    [router.query]
  );
  const setFilters = React.useCallback(
    (next: CandyFilters) => {
      const query = Object.fromEntries(
        Object.entries(next)
          .filter(([, value]) => value !== undefined)
          .map(([name, value]) => [name, String(value)])
      );
      void router.replace({ pathname: router.pathname, query }, undefined, {
        shallow: true,
      });
    },
    [router]
  );
  const { data, isLoading, page, handleNextPage, handlePrevPage } =
    useFilteredCandies(filters);

  return (
    <>
      <Seo title="store" />
      <Box>
        <Box maxWidth="3xl" margin="0 auto" px={5}>
          <CandyFilterControls filters={filters} onChange={setFilters} />
          <Center w="full" mb={2}>
            {data && (
              <Pagination
                handleNextPage={handleNextPage}
                handlePrevPage={handlePrevPage}
                page={page}
                prevDisabled={page === 1}
                nextDisabled={!data.nextCursor}
                hasMore={Boolean(data.nextCursor)}
              />
            )}
          </Center>

          {data && data.items.length === 0 && (
            <Center my={8}>No candies match.</Center>
          )}

          <SimpleGrid
            columns={{ sm: 2, md: 3 }}
            spacing={{ base: 3, md: 4, lg: 4 }}
          >
            {isLoading &&
              Array(6)
                .fill(0)
                .map((_, i) => (
                  <Skeleton key={i}>
                    <CandyCard candy={fakeCandy} />
                  </Skeleton>
                ))}
            {!isLoading &&
              data?.items.map((candy) => (
                <GridItem key={candy._id}>
                  <CandyCard candy={candy} />
                </GridItem>
              ))}
          </SimpleGrid>
        </Box>
      </Box>
    </>
  );
};

Store.getLayout = (page) => {
  return <BaseLayout>{page}</BaseLayout>;
};

export default Store;
