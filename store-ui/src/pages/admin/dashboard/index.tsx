import { usePaginatedOrderQueryAdmin } from "@/api/order";
import OrderDataTable from "@/components/order-data-table";
import Seo from "@/components/shared/seo";
import usePagination from "@/hooks/use-pagination/usePagination";
import AdminLayout from "@/layouts/admin-layout";
import { NextPageWithLayout } from "@/pages/_app";
import {
  Container,
  Heading,
} from "@chakra-ui/react";

const AdminDashboard: NextPageWithLayout = () => {
  const { page, cursor, handleNextPage, handlePrevPage } = usePagination();

  const { data: orders, isLoading } = usePaginatedOrderQueryAdmin(cursor);

  if (isLoading) {
    return <></>;
  }

  return (
    <>
      <Seo title="Orders" />
      <Container
        maxW="3xl"
        py={{ base: "12", md: "24" }}
        px={{ base: "0", sm: "8" }}
      >
        <Heading as="h1">Orders placed</Heading>
        {orders && (
          <OrderDataTable
            {...{ page }}
            data={orders}
            linkUrl="/admin/order"
            nextPage={() => handleNextPage(orders.nextCursor)}
            previousPage={handlePrevPage}
          />
        )}
      </Container>
    </>
  );
};

AdminDashboard.getLayout = (page) => {
  return <AdminLayout>{page}</AdminLayout>;
};

export default AdminDashboard;
