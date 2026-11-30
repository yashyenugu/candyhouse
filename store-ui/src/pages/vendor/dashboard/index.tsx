import { usePaginatedCandyQueryVendor } from "@/api/candy";
import Seo from "@/components/shared/seo";
import Pagination from "@/components/shared/pagination";
import VendorCandyCard from "@/components/vendor-candy-card";
import usePagination from "@/hooks/use-pagination/usePagination";
import VendorLayout from "@/layouts/vendor-layout";
import { NextPageWithLayout } from "@/pages/_app";
import { fakeCandy } from "@/utils/fake";
import {
  Box,
  Center,
  GridItem,
  SimpleGrid,
  Skeleton,
} from "@chakra-ui/react";

const VendorDashboard: NextPageWithLayout = () => {
  const { page, cursor, handleNextPage, handlePrevPage } = usePagination();

  const { data, isLoading } = usePaginatedCandyQueryVendor(cursor);

  if (isLoading) {
    return <></>;
  }

  return (
    <>
      <Seo title="Vendor Dashboard" />
      <Box>
        <Box maxWidth="3xl" margin="0 auto" px={5}>
          <SimpleGrid
            columns={{ sm: 2, md: 3 }}
            spacing={{ base: 3, md: 4, lg: 4 }}
          >
            {isLoading &&
              Array(6)
                .fill(0)
                .map((_, i) => (
                  <Skeleton key={i}>
                    <VendorCandyCard candy={fakeCandy} />
                  </Skeleton>
                ))}
            {!isLoading &&
              data?.items.map((candy) => (
                <GridItem key={candy._id}>
                  <VendorCandyCard candy={candy} />
                </GridItem>
              ))}
          </SimpleGrid>
          {data && (
            <Center my={4}>
              <Pagination
                page={page}
                handleNextPage={() => handleNextPage(data.nextCursor)}
                handlePrevPage={handlePrevPage}
                hasMore={Boolean(data.nextCursor)}
              />
            </Center>
          )}
        </Box>
      </Box>
    </>
  );
};

VendorDashboard.getLayout = (page) => {
  return <VendorLayout>{page}</VendorLayout>;
};

export default VendorDashboard;
