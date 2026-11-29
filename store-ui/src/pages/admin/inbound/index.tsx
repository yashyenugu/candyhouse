import { Button, Center, Container, Heading } from "@chakra-ui/react";
import { useState } from "react";
import AdminLayout from "@/layouts/admin-layout";
import { NextPageWithLayout } from "@/pages/_app";
import Seo from "@/components/shared/seo";
import Pagination from "@/components/shared/pagination";
import ShipmentTable from "@/components/shipments/shipment-table";
import ReceiveModal from "@/components/shipments/receive-modal";
import usePagination from "@/hooks/use-pagination/usePagination";
import { useShipmentsQuery } from "@/api/shipment";
import { Shipment } from "@/api/shipment/types";

const Inbound: NextPageWithLayout = () => {
  const { page, cursor, handleNextPage, handlePrevPage } = usePagination();
  const { data } = useShipmentsQuery(cursor, "pending");
  const [receiving, setReceiving] = useState<Shipment>();

  return (
    <>
      <Seo title="Inbound shipments" />
      <Container maxW="3xl" py={8}>
        <Heading size="md" mb={4}>
          Waiting to be received
        </Heading>
        {data && (
          <>
            <ShipmentTable
              shipments={data.items}
              linkUrl="/admin/inbound"
              actions={(shipment) => (
                <Button
                  size="sm"
                  colorScheme="pink"
                  onClick={() => setReceiving(shipment)}
                >
                  Receive
                </Button>
              )}
            />
            <Center mt={4}>
              <Pagination
                page={page}
                handleNextPage={() => handleNextPage(data.nextCursor)}
                handlePrevPage={handlePrevPage}
                hasMore={Boolean(data.nextCursor)}
              />
            </Center>
          </>
        )}
        <ReceiveModal
          shipment={receiving}
          onClose={() => setReceiving(undefined)}
        />
      </Container>
    </>
  );
};

Inbound.getLayout = (page) => <AdminLayout>{page}</AdminLayout>;

export default Inbound;
